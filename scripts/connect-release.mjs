// PC 연결 도구를 새로 빌드한 뒤 배포 목록(shared/connect-release.json)을 맞춘다.
//   cargo build --release && cargo build --release --features bundle --bin ieum-connect-setup  (daemon 폴더에서)
//   node scripts/connect-release.mjs   → 버전·태그·SHA-256 갱신, 올릴 명령 안내(직접 올리지는 않음)
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const version = readFileSync('daemon/Cargo.toml', 'utf8').match(/^version = "([^"]+)"/m)[1];
const files = {};
for (const name of ['ieum-connect.exe', 'ieum-connect-tray.exe']) {
  const exe = readFileSync('daemon/target/release/' + name);
  // 새 PC에 없는 부품이 필요하면 프로그램이 켜지지 않는다 (daemon/.cargo/config.toml)
  if (/vcruntime140/i.test(exe.toString('latin1')))
    throw new Error(name + '에 vcruntime140.dll이 필요합니다. RUSTFLAGS에 -C target-feature=+crt-static을 넣어 다시 만드세요.');
  files[name] = createHash('sha256').update(exe).digest('hex');
}
// 설치 프로그램은 방금 만든 두 실행 파일을 그대로 담고 있어야 한다
const kit = readFileSync('daemon/target/release/ieum-connect-setup.exe');
for (const name of Object.keys(files))
  if (kit.indexOf(readFileSync('daemon/target/release/' + name)) < 0) throw new Error('ieum-connect-setup.exe가 옛 ' + name + '을 담고 있습니다. 설치 프로그램을 다시 만드세요.');
const setup = createHash('sha256').update(kit).digest('hex');
const tag = 'pc-v' + version;
writeFileSync('shared/connect-release.json', JSON.stringify({ version, tag, files, setup }, null, 2) + '\n');
console.log('gh release create ' + tag + ' ' + [...Object.keys(files), 'ieum-connect-setup.exe'].map((n) => 'daemon/target/release/' + n).join(' ') + ' --title "PC 연결 도구 ' + version + '"');
