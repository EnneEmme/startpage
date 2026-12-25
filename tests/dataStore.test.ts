import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  DataStore,
  DEFAULT_CONFIG,
  ESAMI_SCRIPT,
  ORARI_SCRIPT,
  sanitizeLinkItem,
  UNIMIB_ESAMI_BASE_URL,
  UNIMIB_ORARI_BASE_URL,
} from '../src/engine/dataStore';
import { rankStorage } from '../src/engine/rankStorage';
import type { LinkItem } from '../src/types/startpage';

describe('DataStore Engine & Edge Cases', () => {
  let dataStore: DataStore;

  beforeEach(() => {
    localStorage.clear();
    dataStore = new DataStore();
    dataStore.resetToDefault();
  });

  it('loads default links and categories on initialization', () => {
    const links = dataStore.getLinks();
    expect(links.length).toBe(DEFAULT_CONFIG.commands.length);

    const categories = dataStore.getCategories();
    expect(categories.length).toBeGreaterThan(0);
    expect(categories.some(c => c.name === 'Social')).toBe(true);
    expect(categories.some(c => c.name === 'AI & LLMs')).toBe(true);
  });

  it('adds a new link item and updates localStorage', () => {
    const newLink: LinkItem = {
      id: 'custom_blog',
      title: 'My Custom Blog',
      url: 'https://myblog.com',
      aliases: ['blog'],
      category: 'Dev',
    };

    dataStore.addLink(newLink);
    const updatedLinks = dataStore.getLinks();
    expect(updatedLinks.some(l => l.id === 'custom_blog')).toBe(true);

    const reloadedStore = new DataStore();
    expect(reloadedStore.getLinks().some(l => l.id === 'custom_blog')).toBe(true);
  });

  it('removes a link item successfully', () => {
    dataStore.removeLink('mail');
    expect(dataStore.getLinks().some(l => l.id === 'mail')).toBe(false);
  });

  it('exports and imports valid JSON configuration', () => {
    const exportedJson = dataStore.exportJson();
    expect(typeof exportedJson).toBe('string');
    expect(exportedJson).toContain('Mail');

    const success = dataStore.importJson(exportedJson);
    expect(success).toBe(true);
  });

  it('handles invalid or corrupted JSON gracefully during import', () => {
    expect(dataStore.importJson('invalid json string {')).toBe(false);
    expect(dataStore.importJson('{"someKey": 123}')).toBe(false);
  });

  describe('importJsonDetailed structured import errors (P7/R3)', () => {
    it('returns ok on a valid backup (both accepted shapes)', () => {
      expect(dataStore.importJsonDetailed(dataStore.exportJson())).toEqual({ ok: true });
      expect(
        dataStore.importJsonDetailed(
          JSON.stringify({
            commands: [
              { id: 'a', title: 'A', url: 'https://a.example.com', aliases: [], category: 'Dev' },
            ],
          }),
        ),
      ).toEqual({ ok: true });
    });

    it('reports Invalid JSON for a non-parseable payload', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const result = dataStore.importJsonDetailed('invalid json string {');
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toBe('Invalid JSON');
      warnSpy.mockRestore();
    });

    it('reports an unrecognized shape when no commands array exists', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      for (const payload of ['{"someKey": 123}', '[{"id":"x"}]', 'null', '42']) {
        const result = dataStore.importJsonDetailed(payload);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain('missing "commands" array');
      }
      warnSpy.mockRestore();
    });

    it('reports a backup whose entries all miss required fields (and keeps current links)', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const payload = JSON.stringify({ commands: [{ id: 'only-id' }, { nope: true }] });
      const result = dataStore.importJsonDetailed(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain('No valid links');
      // Failed import must not wipe the current configuration
      expect(dataStore.getLinks().some(l => l.id === 'mail')).toBe(true);
      warnSpy.mockRestore();
    });

    it('boolean importJson stays the compat wrapper over the same pipeline', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(dataStore.importJson('invalid json string {')).toBe(false);
      expect(dataStore.importJson('{"commands": []}')).toBe(true); // empty backup stays importable
      warnSpy.mockRestore();
    });
  });

  it('recovers gracefully from corrupted localStorage data', () => {
    localStorage.setItem('startpage_custom_links', 'CORRUPTED_{{{JSON');
    const corruptedStore = new DataStore();
    expect(corruptedStore.getLinks().length).toBe(DEFAULT_CONFIG.commands.length);
  });

  it('preserves user link reordering across reloads (no default-order re-sort)', () => {
    // Move 'mail' (first default) to the very end of the master list
    const links = dataStore.getLinks();
    const mail = links.find(l => l.id === 'mail')!;
    const reordered = [...links.filter(l => l.id !== 'mail'), mail];
    localStorage.setItem('startpage_custom_links', JSON.stringify({ commands: reordered }));

    const reloadedStore = new DataStore();
    const reloadedIds = reloadedStore.getLinks().map(l => l.id);
    expect(reloadedIds[reloadedIds.length - 1]!).toBe('mail');
    expect(DEFAULT_CONFIG.commands[0]!.id).toBe('mail'); // sanity: it used to be first
    expect(reloadedIds[0]).not.toBe('mail');
  });

  it('preserves user renames of default links across reloads (no force-sync)', () => {
    const links = dataStore.getLinks();
    const renamed = links.map(l =>
      l.id === 'youtube' ? { ...l, title: 'YT Video', aliases: ['myvideo'] } : l,
    );
    localStorage.setItem('startpage_custom_links', JSON.stringify({ commands: renamed }));

    const reloadedStore = new DataStore();
    const yt = reloadedStore.getLinks().find(l => l.id === 'youtube');
    expect(yt?.title).toBe('YT Video');
    expect(yt?.aliases).toEqual(['myvideo']);
  });

  it('runs the legacy migration exactly once (flag in localStorage)', () => {
    // Simulate a pre-migration profile: flag absent (beforeEach already ran it on fresh defaults)
    localStorage.removeItem('startpage_migrations');
    const legacy = [
      {
        id: 'old_llm',
        title: 'Old LLM',
        url: 'https://example.com',
        aliases: [],
        category: 'LLMs 2',
      },
    ];
    localStorage.setItem('startpage_custom_links', JSON.stringify({ commands: legacy }));

    const migrated = new DataStore();
    expect(migrated.getLinks()[0]!.category).toBe('AI & LLMs');
    expect(localStorage.getItem('startpage_migrations')).toContain('v2_legacy_normalization');

    // Second load: user data untouched even if it looks legacy-shaped again
    const links = migrated.getLinks().map(l => ({ ...l, category: 'LLMs 2' }));
    localStorage.setItem('startpage_custom_links', JSON.stringify({ commands: links }));
    const secondLoad = new DataStore();
    expect(secondLoad.getLinks()[0]!.category).toBe('LLMs 2');
  });

  it('ships a default config with first-party Unimib scripts (D3)', () => {
    const nonUnimib = DEFAULT_CONFIG.commands.filter(
      l => l.id !== 'unimib_orari' && l.id !== 'unimib_esami',
    );
    for (const link of nonUnimib) {
      expect(link.isScript).toBeUndefined();
      expect(link.scriptContent).toBeUndefined();
      expect(link.url.toLowerCase().startsWith('javascript:')).toBe(false);
    }
    const orari = DEFAULT_CONFIG.commands.find(l => l.id === 'unimib_orari')!;
    expect(orari.isScript).toBe(true);
    expect(orari.scriptContent).toBe(ORARI_SCRIPT);
    expect(orari.url).toBe('javascript:updateOrari()');
    expect(orari.dynamicUrlRule).toBe('unimib_orari');

    const esami = DEFAULT_CONFIG.commands.find(l => l.id === 'unimib_esami')!;
    expect(esami.isScript).toBe(true);
    expect(esami.scriptContent).toBe(ESAMI_SCRIPT);
    expect(esami.url).toBe('javascript:updateEsami()');
    expect(esami.dynamicUrlRule).toBe('unimib_esami');
  });

  it('migration v4 restores stored Unimib links to first-party scripts (idempotent)', () => {
    localStorage.clear();
    localStorage.setItem(
      'startpage_migrations',
      JSON.stringify({ v2_legacy_normalization: true, migrated_v3_unimib_dynamic: true }),
    );
    const legacyCommands = [
      {
        // user-renamed + customized: only the machinery must be restored
        id: 'unimib_orari',
        title: 'Lezioni mie',
        url: UNIMIB_ORARI_BASE_URL,
        aliases: ['orari'],
        category: 'ScuolaCustom',
        icon: 'https://example.com/icon.png',
        dynamicUrlRule: 'unimib_orari',
      },
      {
        // legacy shape without dynamicUrlRule: matched by id/title, rule ensured
        id: 'esami',
        title: 'Esami',
        url: UNIMIB_ESAMI_BASE_URL,
        aliases: ['esami'],
        category: 'School',
      },
      {
        // untouched: an unrelated custom bookmarklet stays as-is (user data)
        id: 'mybm',
        title: 'My Bookmarklet',
        url: 'javascript:alert(1)',
        aliases: [],
        category: 'Tools',
        isScript: true,
        scriptContent: 'alert(1)',
      },
    ];
    localStorage.setItem('startpage_custom_links', JSON.stringify({ commands: legacyCommands }));

    const migrated = new DataStore();
    const links = migrated.getLinks();

    const orari = links.find(l => l.id === 'unimib_orari')!;
    expect(orari.isScript).toBe(true);
    expect(orari.scriptContent).toBe(ORARI_SCRIPT);
    expect(orari.url).toBe('javascript:updateOrari()');
    expect(orari.dynamicUrlRule).toBe('unimib_orari');
    // rename/custom icons/category survive
    expect(orari.title).toBe('Lezioni mie');
    expect(orari.icon).toBe('https://example.com/icon.png');
    expect(orari.category).toBe('ScuolaCustom');

    const esami = links.find(l => l.id === 'esami')!;
    expect(esami.isScript).toBe(true);
    expect(esami.scriptContent).toBe(ESAMI_SCRIPT);
    expect(esami.url).toBe('javascript:updateEsami()');
    expect(esami.dynamicUrlRule).toBe('unimib_esami');

    // unrelated user scripts are NOT touched by the Unimib migration
    const bm = links.find(l => l.id === 'mybm')!;
    expect(bm.isScript).toBe(true);

    expect(localStorage.getItem('startpage_migrations')).toContain(
      'migrated_v4_restore_unimib_scripts',
    );
    const persisted = JSON.parse(localStorage.getItem('startpage_custom_links')!) as {
      commands: LinkItem[];
    };
    const persistedUnimib = persisted.commands.filter(
      l => l.id === 'unimib_orari' || l.id === 'esami',
    );
    for (const item of persistedUnimib) {
      expect(item.scriptContent).toBeDefined();
      expect(item.isScript).toBe(true);
    }

    // idempotent: a reload leaves everything identical
    const second = new DataStore();
    expect(second.getLinks()).toEqual(links);
  });

  it('edits a link in place preserving its position in the category column', () => {
    const social = dataStore.getCategories().find(c => c.name === 'Social')!;
    const firstId = social.links[0]!.id;
    const edited = { ...social.links[0]!, title: 'Renamed First' };

    dataStore.updateLink(edited);

    const after = dataStore.getCategories().find(c => c.name === 'Social')!;
    expect(after.links[0]!.id).toBe(firstId);
    expect(after.links[0]!.title).toBe('Renamed First');
  });

  it('sanitizeLinkItem drops unrecoverable entries and fills defaults', () => {
    expect(sanitizeLinkItem(null)).toBeNull();
    expect(sanitizeLinkItem(42)).toBeNull();
    expect(sanitizeLinkItem({ title: 'No Id', url: 'https://x.com' })).toBeNull();
    expect(sanitizeLinkItem({ id: 'x', url: 'https://x.com' })).toBeNull();

    const clean = sanitizeLinkItem({
      id: 'x',
      title: 'X',
      url: 'https://x.com',
      aliases: 'not-an-array',
    });
    expect(clean).not.toBeNull();
    expect(clean!.aliases).toEqual([]);
    expect(clean!.category).toBe('General');
  });

  it('sanitizes malformed items coming from localStorage instead of crashing', () => {
    const malformed = [
      { id: 'ok', title: 'Ok', url: 'https://ok.com' }, // missing aliases -> []
      { id: 'broken-no-url', title: 'Broken' }, // dropped
      'not-an-object', // dropped
      { id: 'ok2', title: 'Ok2', url: 'https://ok2.com', aliases: ['a', 7, 'b'] }, // aliases filtered
    ];
    localStorage.setItem('startpage_custom_links', JSON.stringify({ commands: malformed }));

    const store = new DataStore();
    const links = store.getLinks();
    expect(links.map(l => l.id)).toEqual(['ok', 'ok2']);
    expect(links[0]!.aliases).toEqual([]);
    expect(links[1]!.aliases).toEqual(['a', 'b']);
  });

  it('export includes rank data and import restores it', () => {
    rankStorage.clear();
    rankStorage.recordUsage('mail');
    rankStorage.recordUsage('mail');

    const exported = dataStore.exportJson();
    expect(exported).toContain('"ranks"');
    expect(exported).toContain('"mail"');

    rankStorage.clear();
    expect(rankStorage.getRankBonus('mail')).toBe(0);

    const success = dataStore.importJson(exported);
    expect(success).toBe(true);
    expect(rankStorage.getRankData()['mail']!.clicks).toBe(2);

    rankStorage.clear();
  });

  describe('import hardening against stored-XSS scripts (D2)', () => {
    it('strips isScript/scriptContent from imported items but keeps the web url', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      (globalThis as Record<string, unknown>).__d2Pwned = undefined;
      const hostile = JSON.stringify({
        commands: [
          {
            id: 'evil1',
            title: 'Evil Blog',
            url: 'https://evil.example.com',
            aliases: ['evil'],
            category: 'Dev',
            isScript: true,
            scriptContent: 'globalThis.__d2Pwned = 1',
          },
        ],
      });

      expect(dataStore.importJson(hostile)).toBe(true);
      const imported = dataStore.getLinks().find(l => l.id === 'evil1');
      expect(imported).toBeDefined();
      expect(imported!.url).toBe('https://evil.example.com');
      expect(imported!.isScript).toBeUndefined();
      expect(imported!.scriptContent).toBeUndefined();
      // No script machinery survived → nothing to execute (stored-XSS disarmed)
      expect((globalThis as Record<string, unknown>).__d2Pwned).toBeUndefined();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Evil Blog'));
      warnSpy.mockRestore();
    });

    it('discards imported items whose url is a javascript: bookmarklet', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const hostile = JSON.stringify({
        commands: [
          {
            id: 'evil2',
            title: 'AlertBomb',
            url: 'javascript:alert(1)',
            aliases: [],
            category: 'Tools',
          },
          {
            id: 'good1',
            title: 'Good',
            url: 'https://good.example.com',
            aliases: [],
            category: 'Tools',
          },
        ],
      });

      expect(dataStore.importJson(hostile)).toBe(true);
      const ids = dataStore.getLinks().map(l => l.id);
      expect(ids).toContain('good1');
      expect(ids).not.toContain('evil2');
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('AlertBomb'));
      warnSpy.mockRestore();
    });

    it('handles mixed good/neutralizable/discardable payloads per-item', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const hostile = JSON.stringify({
        commands: [
          {
            id: 'good1',
            title: 'Good One',
            url: 'https://good.example.com',
            aliases: [],
            category: 'Tools',
          },
          {
            id: 'good2',
            title: 'Good Two',
            url: 'https://good2.example.com',
            aliases: [],
            category: 'Tools',
          },
          {
            id: 'strip1',
            title: 'StripMe',
            url: 'https://strip.example.com',
            aliases: [],
            category: 'Tools',
            scriptContent: 'alert(1)',
          },
          {
            id: 'drop1',
            title: 'DropMe',
            url: 'javascript:alert(document.cookie)',
            aliases: [],
            category: 'Tools',
            isScript: true,
          },
        ],
      });

      expect(dataStore.importJson(hostile)).toBe(true);
      const links = dataStore.getLinks();
      expect(links.map(l => l.id)).toEqual(['good1', 'good2', 'strip1']);
      const stripped = links.find(l => l.id === 'strip1')!;
      expect(stripped.scriptContent).toBeUndefined();
      expect(stripped.url).toBe('https://strip.example.com');
      warnSpy.mockRestore();
    });

    it('discards scripted items whose remaining url is not web-navigable', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const hostile = JSON.stringify({
        commands: [
          {
            id: 'evil3',
            title: 'FtpScript',
            url: 'ftp://files.example.com/x',
            aliases: [],
            category: 'Tools',
            isScript: true,
            scriptContent: 'alert(1)',
          },
        ],
      });

      expect(dataStore.importJson(hostile)).toBe(true);
      expect(dataStore.getLinks().some(l => l.id === 'evil3')).toBe(false);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('FtpScript'));
      warnSpy.mockRestore();
    });

    it('load() from own localStorage stays permissive (trusted profile data)', () => {
      localStorage.clear();
      localStorage.setItem(
        'startpage_custom_links',
        JSON.stringify({
          commands: [
            {
              id: 'my_bookmarklet',
              title: 'My Bookmarklet',
              url: 'javascript:alert(1)',
              aliases: [],
              category: 'Tools',
              isScript: true,
              scriptContent: 'alert(1)',
            },
          ],
        }),
      );
      localStorage.setItem(
        'startpage_migrations',
        JSON.stringify({ v2_legacy_normalization: true }),
      );

      const store = new DataStore();
      const kept = store.getLinks().find(l => l.id === 'my_bookmarklet');
      expect(kept).toBeDefined();
      expect(kept!.isScript).toBe(true);
      expect(kept!.scriptContent).toBe('alert(1)');
    });

    it('export→import round-trip of the default profile keeps the Unimib links', () => {
      const exported = dataStore.exportJson();
      expect(dataStore.importJson(exported)).toBe(true);
      const links = dataStore.getLinks();
      expect(links.some(l => l.id === 'unimib_orari')).toBe(true);
      expect(links.some(l => l.id === 'unimib_esami')).toBe(true);
    });

    it('a tampered Unimib-shaped item is re-canonicalized on import', () => {
      const hostile = JSON.stringify({
        commands: [
          {
            id: 'unimib_orari',
            title: 'Orari',
            url: 'javascript:evil()',
            aliases: ['orari'],
            category: 'School',
            dynamicUrlRule: 'unimib_orari',
            isScript: true,
            scriptContent: 'globalThis.__d2Tampered = 1',
          },
        ],
      });

      expect(dataStore.importJson(hostile)).toBe(true);
      const orari = dataStore.getLinks().find(l => l.id === 'unimib_orari')!;
      // Unimib links are canonicalized to the trusted script, dropping tampered payload
      expect(orari.scriptContent).toBe(ORARI_SCRIPT);
      expect(orari.isScript).toBe(true);
      expect(orari.url).toBe('javascript:updateOrari()');
      expect(orari.dynamicUrlRule).toBe('unimib_orari');
      expect((globalThis as Record<string, unknown>).__d2Tampered).toBeUndefined();
    });

    it('contains new default links for MS Playground, Cartesia, and Speechify', () => {
      const links = dataStore.getLinks();
      const msPlayground = links.find(l => l.id === 'ms_playground');
      expect(msPlayground).toBeDefined();
      expect(msPlayground?.category).toBe('ImGen');
      expect(msPlayground?.url).toBe('https://playground.microsoft.ai');

      const cartesia = links.find(l => l.id === 'cartesia');
      expect(cartesia).toBeDefined();
      expect(cartesia?.category).toBe('Media');
      expect(cartesia?.url).toBe('https://play.cartesia.ai/dashboard');

      const speechify = links.find(l => l.id === 'speechify');
      expect(speechify).toBeDefined();
      expect(speechify?.category).toBe('Media');
      expect(speechify?.url).toBe('https://platform.speechify.ai/');
    });

    it('contains Flow, Flow Music, Stitch, Sophon and respects the requested AI & LLMs column order', () => {
      const links = dataStore.getLinks();
      const aiLinks = links.filter(l => l.category === 'AI & LLMs');

      expect(aiLinks.map(l => l.id).slice(0, 9)).toEqual([
        'gemini',
        'aistudio',
        'artificialanalysis',
        'openrouter',
        'llmstats',
        'flow',
        'flowmusic',
        'stitch',
        'sophon',
      ]);

      const flow = aiLinks.find(l => l.id === 'flow');
      expect(flow).toBeDefined();
      expect(flow?.title).toBe('Flow');
      expect(flow?.url).toBe('https://flow.google.com');
      expect(flow?.aliases).toContain('flow');

      const flowMusic = aiLinks.find(l => l.id === 'flowmusic');
      expect(flowMusic).toBeDefined();
      expect(flowMusic?.title).toBe('Flow Music');
      expect(flowMusic?.url).toBe('https://www.flowmusic.app');
      expect(flowMusic?.aliases).toContain('flowmusic');

      const stitch = aiLinks.find(l => l.id === 'stitch');
      expect(stitch).toBeDefined();
      expect(stitch?.title).toBe('Stitch');
      expect(stitch?.url).toBe('https://stitch.google.com');
      expect(stitch?.aliases).toContain('stitch');

      const sophon = aiLinks.find(l => l.id === 'sophon');
      expect(sophon).toBeDefined();
      expect(sophon?.title).toBe('Sophon');
      expect(sophon?.url).toBe('https://sophon.at');
      expect(sophon?.aliases).toContain('sophon');
    });

    it('configures Unimib Orari and Esami scripts for year 2', () => {
      expect(ORARI_SCRIPT).toContain('txtcurr=2+-+PERCORSO+COMUNE');
      expect(ORARI_SCRIPT).toContain('anno2%5B%5D=GGG%7C2');
      expect(ORARI_SCRIPT).toContain('ar_codes_=&ar_select_=');
      expect(ORARI_SCRIPT).toContain('faculty_group=0#');

      expect(ESAMI_SCRIPT).toContain('anno2%5B%5D=2');
      expect(ESAMI_SCRIPT).toContain('esami_cdl=F1802Q');
    });

    it('uses the expected default category column order', () => {
      expect(dataStore.getCategories().map(c => c.name)).toEqual([
        'Social',
        'Fun',
        'Reading & News',
        'School',
        'Programming',
        'AI & LLMs',
        'ImGen',
        'Media',
      ]);
    });

    it('updates School links: removes CRV and Info, contains IR', () => {
      const links = dataStore.getLinks();
      const schoolLinks = links.filter(l => l.category === 'School');

      expect(schoolLinks.find(l => l.id === 'crv')).toBeUndefined();
      expect(schoolLinks.find(l => l.id === 'info_course')).toBeUndefined();

      const ir = schoolLinks.find(l => l.id === 'ir');
      expect(ir).toBeDefined();
      expect(ir?.title).toBe('IR');
      expect(ir?.url).toBe('https://elearning.unimib.it/course/view.php?id=68846');
      expect(ir?.aliases).toEqual(['IR', 'ir', 'information retrieval']);
    });
  });
});
