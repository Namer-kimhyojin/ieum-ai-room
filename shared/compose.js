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
// Only compare marked event facts. Deadlines, attendee check-in and other
// appointments may legitimately differ from the event itself.
function noticeFactIssues(d) {
  const text = String(d.notice || '')
    .normalize('NFKC')
    .replace(/[^\S\r\n]+/g, ' ');
  const issues = new Set();
  const mismatch = (label, found, expected) => {
    issues.add(
      '안내문의 ' +
        label +
        ' ‘' +
        found.trim() +
        '’ 부분을 확인하세요. 확정값은 ‘' +
        expected +
        '’입니다. 문안 또는 공통 정보를 수정하세요.',
    );
  };
  if (Number.isSafeInteger(d.capacity)) {
    for (const m of text.matchAll(
      /(?:정원|(?:참가|모집|수강|참여)\s*인원|선착순|최대)\s*(?:은|이|는|을|으로)?\s*[:·-]?\s*(?:총|최대|선착순|모두)?\s*(\d+(?:,\d{3})*)\s*(?:명|인(?!당))/g,
    )) {
      if (/(?:당|조별|팀별|동반자?|가족별|강사|보호자|대기자)(?:는|은)?\s*$/.test(text.slice(0, m.index)))
        continue;
      if (Number(m[1].replaceAll(',', '')) !== d.capacity) mismatch('정원', m[1] + '명', d.capacity + '명');
    }
  }

  const otherBefore =
    /(?:접수|신청|등록|예약|입장|도착|출발|개방|집결|제출|발표|마감|기한|종료|문의|상담|식사|점심|저녁|리허설|주차|휴식|참석\s*확인|결과\s*발표)(?:\s*(?:시작|기간|일시|일자|시간|마감|기한|일)){0,3}\s*(?:은|는|을|를|이|가)?\s*[:·-]?\s*$/;
  const otherAfter =
    /^(?:에|부터|까지|전까지|이전|내|은|는|이|가)?\s*(?:온라인(?:으로)?\s*|방문\s*|전화로\s*)?(?:사전\s*)?(?:신청|접수|마감|등록|예약|입장|도착|집결|제출|개방|종료|출발|문의|결과\s*발표)/;
  const eventBefore =
    /(?:행사|강연|수업|교육|강의|공연|모임|행사일|교육일|강연일|개최일|일시|일자|날짜|시작\s*시각|시작\s*시간|시작일|시작|개회|개강|(?:행사|강연|수업|교육|강의|^|[,/|]\s*)\s*시간)\s*(?:은|는|이|가)?\s*[:·-]?\s*$/;
  const eventAfter = /^(?:에|부터|에\s*바로)?\s*(?:시작|열립|개최|개회|개강|진행|만나|뵙)/;
  const weekday = /^\s*\.?\s*(?:\(\s*[월화수목금토일](?:요일)?\s*\)|[월화수목금토일]요일)?\s*/;
  const clock =
    /(?<!\d)(?:(오전|오후)\s*)?(\d{1,2})\s*(?::\s*(\d{2})|시(?!간|작|민|립|설)(?:\s*(?:(\d{1,2})\s*분|(반)))?)/g;
  const calendar = /(?<!\d)(?:(\d{4})\s*[년./-]\s*)?(\d{1,2})\s*([월./-])\s*(\d{1,2})(?!\d)일?/g;
  const atStart = new RegExp('^' + clock.source);
  const dateClocks = new Map();
  const pad = (value) => String(value).padStart(2, '0');
  let lastOtherEnd = -1;
  for (const m of text.matchAll(calendar)) {
    const lead = text.slice(0, m.index);
    const tail = text.slice(m.index + m[0].length).replace(weekday, '');
    const start = tail.match(atStart);
    const after = tail.slice(start?.[0].length || 0).trimStart();
    // Both ends of a registration window belong to the same deadline.
    const inRange = lastOtherEnd >= 0 && /^\s*(?:부터|[~∼–—-])\s*$/.test(lead.slice(lastOtherEnd));
    const other = inRange || otherBefore.test(lead) || otherAfter.test(after);
    lastOtherEnd = other ? text.length - after.length : -1;
    // A bare 3.5 may be a quantity. Accept short calendar forms in an event context.
    const markedDate =
      /(?:일시|일자|날짜|행사일|교육일|강연일|개최일|시작일)\s*(?:은|는|이|가)?\s*[:·-]?\s*$/.test(lead);
    const event = m[1] || start || m[3] === '월' || markedDate || eventAfter.test(after);
    if (!event) continue;
    if (start) dateClocks.set(text.length - tail.length, !other);
    if (other || !d.date) continue;
    const date = [m[1] || d.date.slice(0, 4), pad(m[2]), pad(m[4])].join('-');
    if (date !== d.date) mismatch('행사일', m[0], d.date);
  }
  for (const m of text.matchAll(clock)) {
    const lead = text.slice(0, m.index);
    const tail = text.slice(m.index + m[0].length).trimStart();
    const adjacent = dateClocks.get(m.index);
    if (!d.time || adjacent === false || otherBefore.test(lead) || otherAfter.test(tail)) continue;
    if (!adjacent && !eventBefore.test(lead) && !eventAfter.test(tail)) continue;
    const h = Number(m[2]);
    const hour = m[1] ? (h % 12) + (m[1] === '오후' ? 12 : 0) : h;
    const minute = Number(m[3] || m[4] || (m[5] ? 30 : 0));
    if ((m[1] && (h < 1 || h > 12)) || pad(hour) + ':' + pad(minute) !== d.time)
      mismatch('시작 시각', m[0], d.time);
  }

  // Match explicit venue labels, leaving separate parking and registration
  // locations alone. A shorter name may omit the room number.
  const place = (s) => String(s).normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  if (d.place) {
    const expected = place(d.place);
    const venueLabel =
      /(?:(?:행사|수업|교육|강연|강의|공연|모임|개최)\s*장소|(?:^|[.,;|·•!?/])[ \t]*장소)\s*(?:는|은|[:·-])\s*/gm;
    const end =
      /[.,;!?]|[·•/|]\s*(?=(?:일시|일자|시간|날짜|정원|대상|참가|인원|신청|접수|기간|문의|모집|교육|행사|강연|주차|준비물|비용|강사|선착순))|입니다|이에요|예요|이며|이고|에서|(?:으)?로\s*(?=확정|결정|선정|오세요|오시|이동|변경)/;
    for (const m of text.matchAll(venueLabel)) {
      const line = text.slice(m.index + m[0].length).split(/[\r\n]/, 1)[0];
      // Compare the full name first, since punctuation can belong to a venue.
      const value = place(line);
      if (value.startsWith(expected) && !value.slice(expected.length).split(end, 1)[0]) continue;
      const found = line.split(end, 1)[0].trim();
      const actual = place(found);
      if (!actual || actual === expected || /^(?:아래|다음|당일|추후|별도|변경|같은|기존|공지)/.test(actual))
        continue;
      const building = /(?:관|센터|학교|홀|강당|대학|공원)$/;
      if (expected.startsWith(actual) && building.test(actual)) continue;
      if (
        building.test(expected) &&
        actual.startsWith(expected) &&
        /^(?:\(|(?:지하)?\d+(?:층|호)|정문|후문|로비|강당)/.test(actual.slice(expected.length))
      )
        continue;
      mismatch('행사 장소', found, d.place);
    }
  }
  return [...issues];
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
  errors.push(...noticeFactIssues(d));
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
        template: '1.6.0',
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
