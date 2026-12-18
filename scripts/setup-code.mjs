// Issues a one-time owner setup code for IEUM_AUTH=passkey. It works for 24 hours after issue.
// The code is written only to a local file; Cloudflare stores only "<SHA-256>:<issued unix time>"
// (secret IEUM_SETUP_HASH). Running it again issues a new code, which allows adding a passkey again
// (e.g. a lost device).
//   node scripts/setup-code.mjs            → write the file and register the hash with wrangler
//   node scripts/setup-code.mjs --no-push  → write the file and print nothing else
import { createHash, randomInt } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1
const raw = Array.from({ length: 20 }, () => alphabet[randomInt(alphabet.length)]).join('');
const code = raw.match(/.{4}/g).join('-');
const digest = createHash('sha256').update(raw).digest('hex');
const issued = Math.floor(Date.now() / 1000);
const until = new Date((issued + 86400) * 1000).toLocaleString('ko-KR', { hour12: false });
const file = 'ieum-setup-code.txt';
fs.writeFileSync(
  file,
  [
    '이음 설정 코드 (한 번만 사용 · 24시간 안에 사용)',
    '',
    code,
    '',
    '사용 기한: ' + until + ' 까지',
    '',
    '1. 협업실 주소의 /room 을 열면 로그인 화면이 나옵니다.',
    '2. 이 코드를 넣고 "패스키 등록"을 누른 뒤 지문·PIN으로 확인하세요.',
    '3. 등록이 끝나면 이 파일을 지우세요. 코드는 다시 쓸 수 없습니다.',
    '',
    '새 기기를 추가하거나 패스키를 잃어버리면: node scripts/setup-code.mjs 를 다시 실행하세요.',
    '패스키를 잃어버렸다면 등록 화면에서 "기존 패스키·로그인 모두 끊기"를 켜세요.',
    '기한이 지나면 "설정 코드가 만료됐습니다"가 나옵니다. 이 명령을 다시 실행해 새 코드를 받으세요.',
    '',
  ].join('\n'),
  { mode: 0o600 },
);
console.log('설정 코드를 ' + file + ' 에 저장했습니다.');
if (!process.argv.includes('--no-push')) {
  const r = spawnSync('npx wrangler secret put IEUM_SETUP_HASH', {
    input: digest + ':' + issued,
    shell: true,
    stdio: ['pipe', 'inherit', 'inherit'],
    env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
  });
  if (r.status !== 0) {
    console.error('IEUM_SETUP_HASH 등록에 실패했습니다. wrangler 로그인 상태를 확인하고 다시 실행하세요.');
    process.exit(1);
  }
}
