import { loadAvailableRelease } from './release-resolver';

const repository = 'AYUUKI-K/meow-message-assistant';
const releaseBase = `https://cdn.jsdelivr.net/gh/${repository}@release/`;
const mirrorBase = `https://testingcf.jsdelivr.net/gh/${repository}@release/`;

void loadAvailableRelease({
  manifestUrls: [
    `https://raw.githubusercontent.com/${repository}/release/latest.json`,
    `${releaseBase}latest.json`,
    `${mirrorBase}latest.json`,
  ],
  assetBases: [releaseBase, mirrorBase],
  fetcher: (input, init) => fetch(input, init),
  load: url => import(/* webpackIgnore: true */ url),
}).catch(error => {
  console.error('[喵喵消息助手] 在线加载失败', error);
  if (typeof toastr !== 'undefined') {
    toastr.error('喵喵消息助手加载失败，请检查网络后重新启用脚本。');
  }
});
