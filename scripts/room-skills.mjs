// 협업실이 나눠 주는 스킬 ZIP. 본문은 scripts/materials.py가 만든 downloads/room-skills.json이고, 여기서는 주소만 채워 묶는다.
// 협업실을 설치하는 PC에는 파이썬이 없을 수 있어 Node.js만 쓴다.
import { crc32, deflateRawSync } from 'node:zlib';

const SLOT = 'https://ieum-room-address.example';

export function zip(files) {
  const parts = [], index = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const path = Buffer.from(name), data = Buffer.from(text), packed = deflateRawSync(data);
    // 만든 시각은 늘 1980-01-01로 적어 같은 내용이면 같은 파일이 된다
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt16LE(0x800, 2);
    head.writeUInt16LE(8, 4);
    head.writeUInt16LE(0x21, 8);
    head.writeUInt32LE(crc32(data), 10);
    head.writeUInt32LE(packed.length, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt16LE(path.length, 22);
    const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), head, path, packed]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(0o100644 * 65536, 6);
    tail.writeUInt32LE(at, 10);
    index.push(Buffer.concat([Buffer.from('PK\x01\x02', 'latin1'), Buffer.from([20, 3]), head, tail, path]));
    parts.push(local);
    at += local.length;
  }
  const list = Buffer.concat(index), end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(index.length, 8);
  end.writeUInt16LE(index.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}

// { 'ieum': Buffer, 'ieum-duet': Buffer, … }
export function roomSkills(source, origin) {
  if (!/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?$/.test(origin)) throw Error('협업실 주소는 https://로 시작하고 뒤에 경로가 없어야 합니다.');
  return Object.fromEntries(Object.entries(source).map(([name, files]) =>
    [name, zip(Object.fromEntries(Object.entries(files).map(([path, text]) => [name + '/' + path, text.replaceAll(SLOT, origin)])))]));
}
