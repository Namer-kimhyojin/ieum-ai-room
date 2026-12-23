// 공개 설명서 사이트(GitHub Pages)에 올릴 PC 연결 도구 설치 문구(connect.txt)와 버전(connect.json).
// ChatGPT Sites 협업실은 실행 파일을 배포할 수 없어 이 둘을 쓴다. 실행 파일은 GitHub Release(shared/connect-release.json)에 있다.
// .txt로 두는 이유: GitHub Pages가 .ps1에는 글자 종류를 알려 주지 않아 PowerShell에서 한글이 깨진다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const { connectScript, connectGuide } = new Function(read('worker/rest-poll.js') + '\n;return { connectScript, connectGuide };')();

export const guide = connectGuide;
export const guideScript = (r) =>
  connectScript(null, r.files, false, null, r.version, 'https://github.com/Namer-kimhyojin/ieum-ai-room/releases/download/' + r.tag + '/');
export const guideVersion = (r) => JSON.stringify({ version: r.version, files: r.files }) + '\n';

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = JSON.parse(read('shared/connect-release.json'));
  process.stdout.write(JSON.stringify({ 'connect.txt': guideScript(r), 'connect.json': guideVersion(r) }));
}
