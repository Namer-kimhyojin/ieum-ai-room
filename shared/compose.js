// The browser and Worker use the same rules. Only an explicit save sends input.
const composeFacts = {
  title: '행사명',
  date: '날짜',
  time: '시작 시각',
  place: '장소',
  capacity: '정원',
  budget: '예산 한도',
  registration: '접수 방법',
};
const composeLimits = {
  title: 90,
  date: 10,
  time: 5,
  place: 120,
  registration: 180,
  purpose: 800,
  audience: 800,
  schedule: 800,
  preparation: 800,
  manager: 800,
  notice: 800,
  request: 2000,
};
const composeTypes = {
  docx: '운영계획서',
  xlsx: '세부예산표',
  pdf: '참가안내문',
  hwpx: '결재용운영계획서',
  pptx: '교육보고자료',
  png: '참가안내포스터',
};
function composeExample() {
  const facts = Object.keys(composeFacts);
  return {
    title: '시민 AI 교육',
    date: '2027-03-20',
    time: '14:00',
    place: '시민회관',
    capacity: 100,
    budget: 3000000,
    registration: '현장 접수',
    purpose: '일상에서 AI를 안전하게 활용하는 방법을 실습합니다.',
    audience: 'AI 활용을 처음 배우는 시민',
    schedule: '14:00  환영 인사와 교육 안내\n14:10  질문 작성과 자료 확인 실습\n15:10  질의응답과 마무리',
    preparation: '접수대와 좌석을 준비하고 실습 환경을 점검합니다. 교재와 만족도 설문을 준비합니다.',
    manager: '시민교육팀',
    notice:
      '교육 시작 10분 전까지 접수대에서 이름을 확인하고 교재를 받아 주세요. 실습에는 개인 정보를 사용하지 않습니다.',
    request:
      '운영계획서와 예산표, 참가 안내문을 만들고 금액과 정원을 검증해 주세요. 외부 게시와 발송은 하지 마세요.',
    items: [
      ['강사료', 2, 600000, '회'],
      ['대관료', 1, 600000, '회'],
      ['교재비', 100, 8000, '부'],
      ['운영비', 1, 400000, '식'],
    ].map(([name, quantity, price, unit]) => ({ name, quantity, price, unit })),
    formats: ['docx', 'xlsx', 'pdf'],
    confirmed: Object.fromEntries(facts.map((k) => [k, true])),
    sources: Object.fromEntries(facts.map((k) => [k, '가상 교육 예시'])),
    requestedRoles: [],
    excludedRoles: [],
  };
}
function checkCompose(d) {
  const errors = [],
    missing = [];
  const validN = (x, start, max) => Number.isSafeInteger(x) && x >= start && x <= max;
  const won = (x) => validN(x, 0, 999999999999);
  const qty = (x) => validN(x, 1, 999999);
  const filled = (x) =>
    typeof x === 'string' && x.trim() && !/^(미정|미확정|확인 중|나중에|TBD)$/i.test(x.trim());
  for (const [k, label] of Object.entries(composeFacts)) {
    const ok = k === 'budget' ? won(d[k]) : k === 'capacity' ? qty(d[k]) : filled(d[k]);
    if (!ok || !filled(d.sources?.[k]) || d.confirmed?.[k] !== true) missing.push(label);
  }
  if (missing.length) errors.push(missing.join(' · ') + '의 값과 출처를 입력하고 확정해 주세요.');
  for (const [k, n] of Object.entries(composeLimits))
    if (typeof d[k] !== 'string' || d[k].length > n)
      errors.push((composeFacts[k] || '입력 내용') + '은 ' + n + '자 이내로 적어 주세요.');
  const date = new Date(d.date + 'T00:00:00Z');
  if (d.date && (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== d.date))
    errors.push('달력에 있는 날짜를 지정하세요.');
  if (d.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time))
    errors.push('시작 시각을 24시간 형식으로 입력하세요.');
  if (
    !Array.isArray(d.formats) ||
    !d.formats.length ||
    d.formats.some((f) => !Object.hasOwn(composeTypes, f)) ||
    new Set(d.formats).size !== d.formats.length
  )
    errors.push('지원하는 결과물 형식을 하나 이상 선택하세요.');
  if (
    ['docx', 'hwpx', 'pptx'].some((f) => d.formats?.includes(f)) &&
    [d.purpose, d.audience, d.schedule, d.preparation, d.manager].some((v) => !filled(v))
  )
    errors.push('운영계획서의 목적, 대상, 진행 순서, 준비 사항과 담당을 채워 주세요.');
  if (d.formats?.includes('png') && typeof posterIssues === 'function') errors.push(...posterIssues(d));
  if ((d.formats?.includes('pdf') || d.formats?.includes('png')) && !filled(d.notice))
    errors.push('안내문에 넣을 문안을 작성하세요.');
  let total = 0;
  if (!Array.isArray(d.items) || !d.items.length || d.items.length > 30)
    errors.push('예산 항목을 1~30개 입력하세요.');
  for (const [i, item] of (Array.isArray(d.items) ? d.items : []).entries()) {
    if (
      !filled(item?.name) ||
      item.name.length > 40 ||
      !filled(item.unit) ||
      item.unit.length > 8 ||
      !qty(item.quantity) ||
      !won(item.price)
    ) {
      errors.push('예산 ' + (i + 1) + '행의 항목, 수량, 단위와 단가를 확인하세요.');
    } else total += item.quantity * item.price;
  }
  if (!won(total)) errors.push('합계는 9,999억 9,999만 9,999원까지 계산할 수 있습니다.');
  const balance = (won(d.budget) ? d.budget : 0) - total,
    excess = Math.max(0, -balance);
  if (excess)
    errors.push('예산을 ' + excess.toLocaleString('ko-KR') + '원 초과했습니다. 수량 또는 단가를 조정하세요.');
  // Only compare explicit facts. A lecturer count or a registration deadline
  // is not necessarily the attendance limit or the start of the event.
  const copy = String(d.notice || '').normalize('NFKC');
  const mismatch = (label, found, expected) =>
    errors.push('안내문에서 ' + label + ' ' + found + '을 확인하세요. 확정값은 ' + expected + '입니다.');
  for (const m of copy.matchAll(
    /(?:정원|참가\s*인원|모집\s*인원|선착순|수강\s*인원|참여\s*인원|최대)\s*(?:은|이|는|을|총|[:·-])?\s*([\d,]+)\s*명/g,
  ))
    if (+m[1].replaceAll(',', '') !== d.capacity) mismatch('정원', m[1] + '명', d.capacity + '명');
  for (const m of copy.matchAll(/(\d{4})[년./-]\s*(\d{1,2})[월./-]\s*(\d{1,2})일?/g)) {
    if (/(?:마감|접수|신청|등록|기한)/.test(copy.slice(Math.max(0, m.index - 12), m.index))) continue;
    const actual = [m[1], m[2].padStart(2, '0'), m[3].padStart(2, '0')].join('-');
    if (actual !== d.date) mismatch('행사일', m[0], d.date);
  }
  for (const m of copy.matchAll(
    /(?:교육\s*시작|시작\s*시각|행사\s*시작|일시)\s*(?:은|는|:)?\s*(오전|오후)?\s*(\d{1,2})(?:시\s*(?:(\d{1,2})분)?|:(\d{2}))/g,
  )) {
    const hour = m[1] ? (Number(m[2]) % 12) + (m[1] === '오후' ? 12 : 0) : +m[2];
    if (String(hour).padStart(2, '0') + ':' + String(m[3] || m[4] || 0).padStart(2, '0') !== d.time)
      mismatch('시각', m[0], d.time);
  }
  return {
    errors,
    missing,
    total,
    balance,
    excess,
    perPerson: qty(d.capacity) ? Math.round(total / d.capacity) : 0,
  };
}
async function composeBundle(d, version = 1) {
  const { errors } = checkCompose(d);
  if (errors.length) throw new Error(errors.join(' '));
  const digest = async (data) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (v) =>
      v.toString(16).padStart(2, '0'),
    ).join('');
  const files = [],
    limit = 8 * 1024 * 1024;
  async function add(format, name, data) {
    if (!(data instanceof Uint8Array) || !data.length || data.byteLength > limit)
      throw new Error(name + '이 비어 있거나 8 MiB 한도를 넘었습니다. 내용을 줄인 뒤 다시 제작하세요.');
    files.push({
      format,
      name,
      data,
      sha256: await digest(data),
      size: data.byteLength,
      version,
    });
  }
  const makers = {
    docx: makeDocx,
    xlsx: makeXlsx,
    pdf: makeNoticePdf,
    hwpx: (input) => makeHangul(input),
    pptx: (input) => makePresentation(input),
    png: (input) => makePoster(input),
  };
  for (const format of d.formats)
    await add(
      format,
      composeTypes[format] + '_v' + version + '.' + format,
      await makers[format]({ ...d, version }),
    );
  const manifest = new TextEncoder().encode(
    JSON.stringify(
      {
        template: '1.4.1',
        version,
        files: files.map(({ data, ...meta }) => meta),
      },
      null,
      2,
    ),
  );
  const zip = await makeZip([
    ...files.map(({ name, data }) => ({ name, data })),
    { name: 'manifest.json', data: manifest },
  ]);
  if (zip.byteLength <= limit) await add('zip', '교육자료_v' + version + '.zip', zip);
  return files;
}
