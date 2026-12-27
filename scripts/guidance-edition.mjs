// 지침의 번호 지키기. 내용이 바뀌면 ‘이번 지침에서 바뀐 점 · 번호’도 함께 올린다.
// skills/editions.json 은 이미 내보낸 지침의 번호와 지문이다. 새 판을 올릴 때 이 파일을 실행해 적는다: node scripts/guidance-edition.mjs
// 예) 1.37.0으로 내보낸 피클 지침을 고치고 번호를 그대로 두면 시험이 막는다(test/guidance-edition.test.mjs).
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const guidanceRoles = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
export const guidanceHash = (source) => createHash('sha256').update(source.replaceAll('\r\n', '\n')).digest('hex').slice(0, 12);
export const guidanceEdition = (source) => /^# 이번 지침에서 바뀐 점 · (\d+\.\d+\.\d+)$/m.exec(source)?.[1] ?? null;
// 막을 까닭. 괜찮으면 null. shipped: 그 비서의 내보낸 번호 → 지문, current: 지금 이음의 판
export function guidanceProblem(source, shipped = {}, current) {
  const version = guidanceEdition(source), older = (a, b) => a.split('.').map(Number).reduce((r, n, i) => r || n - b.split('.')[i], 0) < 0;
  if (!version) return '‘# 이번 지침에서 바뀐 점 · 번호’가 없습니다';
  if (shipped[version]) return shipped[version] === guidanceHash(source) ? null : version + ' 지침의 내용이 바뀌었습니다. 번호를 올리고 바뀐 점을 다시 적으세요';
  return older(version, current) ? version + ' 지침을 내보낸 기록이 없습니다. 번호를 ' + current + '으로 올리거나 기록을 확인하세요' : null;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = 'skills/editions.json', list = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}, { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  for (const role of guidanceRoles) {
    const source = fs.readFileSync('skills/ieum-' + role + '/SKILL.md', 'utf8'), problem = guidanceProblem(source, list[role], version);
    if (problem) throw new Error(role + ' · ' + problem);
    (list[role] ??= {})[guidanceEdition(source)] = guidanceHash(source);
  }
  fs.writeFileSync(file, JSON.stringify(list, null, 1) + '\n');
}
