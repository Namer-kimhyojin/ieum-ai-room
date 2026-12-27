import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { guidanceRoles, guidanceHash, guidanceEdition, guidanceProblem } from '../scripts/guidance-edition.mjs';

const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8')), shipped = JSON.parse(fs.readFileSync('skills/editions.json', 'utf8'));
const read = (role) => fs.readFileSync('skills/ieum-' + role + '/SKILL.md', 'utf8');

test('지침 번호 · 내용이 바뀌면 번호도 오르고, 맨 위에 바뀐 점이 세 줄까지 있다', () => {
  for (const role of guidanceRoles) {
    const source = read(role);
    assert.equal(guidanceProblem(source, shipped[role], version), null, role);
    const top = source.split('\n---\n')[1].trimStart();
    assert.match(top, /^# 이번 지침에서 바뀐 점 · \d+\.\d+\.\d+\n\n(?:- .+\n){1,3}\n/, role);
  }
});

test('피클 지침 · 관리자가 하는 일과 하지 않는 일을 바뀐 점 바로 아래에서 알린다', () => {
  const parts = read('pickle').split(/^(?=# )/m).slice(1);
  assert.match(parts[0], /^# 이번 지침에서 바뀐 점/);
  assert.match(parts[1], /^# 피클은 관리자입니다/);
  assert.match(parts[1], /최종 보고는 문서가 아닙니다/);
  assert.match(parts[1], /정리 담당에게 맡기세요/);
});

test('지침 번호 · 내보낸 지침을 번호 그대로 고치면 막고, 번호를 올리면 받는다', () => {
  const body = (v, text) => '# 이번 지침에서 바뀐 점 · ' + v + '\n\n- ' + text + '\n', old = body('1.37.0', '가');
  const list = { '1.37.0': guidanceHash(old) };
  assert.equal(guidanceProblem(old, list, '1.38.0'), null);
  assert.match(guidanceProblem(body('1.37.0', '나'), list, '1.38.0'), /번호를 올리고/);
  assert.equal(guidanceProblem(body('1.38.0', '나'), list, '1.38.0'), null);
  assert.match(guidanceProblem(body('1.36.5', '나'), list, '1.38.0'), /기록이 없습니다/);
  assert.equal(guidanceEdition('없음'), null);
  assert.equal(guidanceHash(old.replaceAll('\n', '\r\n')), guidanceHash(old));
});

test('설치 안내: 새로 설치하면 새 업무 알림은 부탁하지 않아도 켜고, 예약은 부탁할 때만 만든다', () => {
  const native = fs.readFileSync('skills/ieum-install/references/native.md', 'utf8'), sites = fs.readFileSync('skills/ieum-install/references/sites.md', 'utf8');
  assert.match(native, /새 업무 알림 켜기 \(기본\)\*\* · [^\n]*부탁하지 않아도/);
  assert.match(native, /\*\*사이트 예약\*\* · 사용자가 예약이나 예약 제안을 요청/);
  assert.match(sites, /새 업무 알림\*\* · 새로 설치할 때 기본으로 켭니다/);
  assert.match(sites, /닷츠의 새 업무 알림 구독만 예외/);
});
