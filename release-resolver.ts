type ReleaseSources = {
  manifestUrls: readonly string[];
  assetBases: readonly string[];
  fetcher: typeof fetch;
  load: (url: string) => Promise<unknown>;
};

/** Resolve an available manifest + runtime pair during CDN rollouts. */
export async function loadAvailableRelease({ manifestUrls, assetBases, fetcher, load }: ReleaseSources) {
  const deadline = Date.now() + 18000;
  const attempted = new Set<string>();
  let lastError: unknown;
  const request = async <T>(url: string, timeout: number, consume: (response: Response) => Promise<T>, cache: RequestCache) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('更新检查超时');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(timeout, remaining));
    try {
      const response = await fetcher(url, { cache, credentials: 'omit', signal: controller.signal });
      if (!response.ok) throw new Error(`更新文件 HTTP ${response.status}`);
      return await consume(response);
    } finally {
      clearTimeout(timer);
    }
  };

  for (const endpoint of manifestUrls) {
    try {
      const data = await request(`${endpoint}?t=${Date.now()}`, 3000, response => response.json(), 'no-store');
      if (!data || typeof data.version !== 'string' || typeof data.file !== 'string' || !/^meow-[a-f0-9]{16}\.js$/.test(data.file)) {
        throw new Error('更新清单格式不正确');
      }
      // Try the matching CDN first, then its peer. A later manifest may point to a working older release.
      const matching = assetBases.find(base => endpoint.startsWith(base));
      const bases = matching ? [matching, ...assetBases.filter(base => base !== matching)] : assetBases;
      for (const base of bases) {
        const url = base + data.file;
        if (attempted.has(url)) continue;
        attempted.add(url);
        try {
          // Fetch is abortable; allowing a timed-out import to finish later could start the script twice.
          await request(url, 3500, async response => {
            const mime = response.headers.get('content-type') ?? '';
            if (!/^(?:text|application)\/(?:javascript|ecmascript)(?:\s*;|$)/i.test(mime))
              throw new Error('更新脚本类型不正确');
            await response.arrayBuffer();
          }, 'default');
          await load(url);
          return;
        } catch (error) { lastError = error; }
      }
    } catch (error) { lastError = error; }
  }
  throw lastError ?? new Error('无法取得可用的发布文件');
}
