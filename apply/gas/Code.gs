/**
 * ふらっとなかめ 参加申込フォーム 連携用 GAS サンプル
 *
 * 想定シート構成：
 * 1. 「日程マスタ」シート
 *    A列: 開催ID (eventId)
 *    B列: 開催日表示 (dateLabel) 例: 2026年1月18日（日）
 *    C列: 時間 (time) 例: 14:00〜16:00
 *    D列: 会場 (venue)
 *    E列: 定員 (capacity)
 *    F列: 受付フラグ (isOpen) 例: 受付中 / TRUE
 *    G列: オープンチャットURL (openChatUrl)
 *    H列: 参加コード (passcode)
 *
 * 2. 「申込一覧」シート（1行目ヘッダー）
 *    A列: 申込日時
 *    B列: 開催ID
 *    C列: 表示名
 *    D列: メール
 *    E列: 職種
 *    F列: その他
 *    G列: 参加回数
 *    H列: 参加理由
 *    I列: 同意
 *    J列: ステータス（例: 仮受付 / 承認 / キャンセル）
 *    K列: 確定メール送信済
 *    L列: utm_source
 *    M列: utm_content
 *    N列: utm_medium
 *    O列: 1週間前リマインド送信済
 *    P列: 前日リマインド送信済
 *
 * ※ 確定メール送信用のトリガー設定：
 *    Apps Script の左メニュー「トリガー」から、
 *    関数「handleStatusEdit」、イベントソース「スプレッドシートから」、
 *    イベントの種類「編集時」を「インストール型トリガー」として追加してください。
 *    （単純トリガーの onEdit では MailApp.sendEmail の権限が使えないため）
 */

const SPREADSHEET_ID = '1NCyRkzEoT14guP3R45LpeIlx8Su3Oi8KNAPTdAg_msw';
const SHEET_EVENTS = '日程マスタ';
const SHEET_APPLIES = '申込一覧';
const EVENT_ID_PREFIX = 'TGS';
// 申込通知メールの送信先（複数指定はカンマ区切り。空欄の場合はGAS実行アカウントのメールアドレスへ送信）
const ADMIN_NOTIFY_EMAIL = 'archnurse2020@gmail.com';

function getSpreadsheet() {
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

/**
 * 開催IDの照合用キー（スプレッドシートの数値自動変換 "001" -> "1" 対策）
 */
function normalizeEventIdKey(value) {
  const s = String(value == null ? '' : value).trim();
  if (/^\d+$/.test(s)) {
    return String(Number(s));
  }
  return s;
}

/**
 * 初回セットアップ用（GASエディタから1回だけ実行するとシートとヘッダーを自動作成します）
 */
function setupSheets() {
  const ss = getSpreadsheet();

  // 日程マスタ
  let eventsSheet = ss.getSheetByName(SHEET_EVENTS);
  if (!eventsSheet) {
    eventsSheet = ss.insertSheet(SHEET_EVENTS);
  }
  if (eventsSheet.getLastRow() === 0) {
    eventsSheet.appendRow([
      '開催ID',
      '開催日表示',
      '時間',
      '会場',
      '定員',
      '受付フラグ',
      'オープンチャットURL',
      '参加コード',
    ]);
  }

  // 申込一覧
  let appliesSheet = ss.getSheetByName(SHEET_APPLIES);
  if (!appliesSheet) {
    appliesSheet = ss.insertSheet(SHEET_APPLIES);
  }
  if (appliesSheet.getLastRow() === 0) {
    appliesSheet.appendRow([
      '申込日時',
      '開催ID',
      '表示名',
      'メール',
      '職種',
      'その他',
      '参加回数',
      '参加理由',
      '同意',
      'ステータス',
      '確定メール送信済',
      'utm_source',
      'utm_content',
      'utm_medium',
      '1週間前リマインド送信済',
      '前日リマインド送信済',
    ]);
  }
}

/**
 * 受付中の日程と残席数をJSON配列で返す（doGet）
 */
function doGet() {
  const ss = getSpreadsheet();
  const eventsSheet = ss.getSheetByName(SHEET_EVENTS);
  const appliesSheet = ss.getSheetByName(SHEET_APPLIES);

  if (!eventsSheet) {
    return jsonResponse([]);
  }

  // 開催IDごとの有効申込件数（キャンセル以外）を集計
  const countMap = {};
  if (appliesSheet && appliesSheet.getLastRow() >= 2) {
    const applyRows = appliesSheet
      .getRange(2, 1, appliesSheet.getLastRow() - 1, 11)
      .getDisplayValues();
    applyRows.forEach((row) => {
      const eventKey = normalizeEventIdKey(row[1]);
      const status = String(row[9] || '').trim(); // J列: ステータス
      if (eventKey && status !== 'キャンセル') {
        countMap[eventKey] = (countMap[eventKey] || 0) + 1;
      }
    });
  }

  const lastRow = eventsSheet.getLastRow();
  if (lastRow < 2) {
    return jsonResponse([]);
  }

  const range = eventsSheet.getRange(2, 1, lastRow - 1, 6);
  const rows = range.getValues();
  const displayRows = range.getDisplayValues();
  const result = [];

  rows.forEach((row, index) => {
    const disp = displayRows[index];
    const eventId = String(disp[0] || '').trim();
    const isOpenRaw = row[5];
    const isOpen =
      isOpenRaw === true ||
      String(isOpenRaw).trim() === '受付中' ||
      String(isOpenRaw).trim().toUpperCase() === 'TRUE';

    if (!eventId || !isOpen) return;

    const capacity = Number(row[4] || 0);
    const appliedCount = countMap[normalizeEventIdKey(eventId)] || 0;
    const remaining = Math.max(0, capacity - appliedCount);

    result.push({
      eventId: eventId,
      dateLabel: String(disp[1] || ''),
      time: String(disp[2] || ''),
      venue: String(disp[3] || ''),
      capacity: capacity,
      remaining: remaining,
    });
  });

  return jsonResponse(result);
}

/**
 * 申込内容を「申込一覧」へ記録し、仮受付メールを自動送信（doPost）
 */
function doPost(e) {
  try {
    const rawBody = e && e.postData ? e.postData.contents : '{}';
    const data = JSON.parse(rawBody);

    const eventId = String(data.eventId || '').trim();
    const nickname = String(data.nickname || '').trim();
    const email = String(data.email || '').trim();
    const roles = Array.isArray(data.roles) ? data.roles.join('、') : String(data.roles || '');
    const roleOther = String(data.roleOther || '').trim();
    const participationCount = String(data.participationCount || '').trim();
    const participationReason =
      participationCount === '初めて' ? String(data.participationReason || '').trim() : '';
    const agreed = data.agreed ? '同意済み' : '未同意';
    const utmSource = String(data.utm_source || '').trim();
    const utmContent = String(data.utm_content || '').trim();
    const utmMedium = String(data.utm_medium || '').trim();

    if (!eventId || !nickname || !email) {
      return jsonResponse({ status: 'error', message: '必須項目が不足しています' });
    }

    const ss = getSpreadsheet();
    const sheet = ss.getSheetByName(SHEET_APPLIES);
    if (!sheet) {
      return jsonResponse({ status: 'error', message: '申込一覧シートが見つかりません' });
    }

    ensureParticipationHeaders(sheet);

    const now = new Date();
    sheet.appendRow([
      now,                       // A: 申込日時
      `'${eventId}`,             // B: 開催ID（先頭ゼロ保持のため文字列として保存）
      nickname,                  // C: 表示名
      email,                     // D: メール
      roles,                     // E: 職種
      roleOther,                 // F: その他
      participationCount,        // G: 参加回数
      participationReason,       // H: 参加理由
      agreed,                    // I: 同意
      '仮受付',                  // J: ステータス
      '',                        // K: 確定メール送信済
      utmSource,                 // L: utm_source
      utmContent,                // M: utm_content
      utmMedium,                 // N: utm_medium
      '',                        // O: 1週間前リマインド送信済
      '',                        // P: 前日リマインド送信済
    ]);

    // 日程情報取得
    const eventInfo = findEventInfo(ss, eventId);

    // 仮受付メール自動送信
    sendProvisionalEmail({
      email: email,
      nickname: nickname,
      eventId: eventId,
      eventInfo: eventInfo,
      roles: roles,
      roleOther: roleOther,
      participationCount: participationCount,
      participationReason: participationReason,
    });

    // 運営向けの新規申込通知メール自動送信
    try {
      sendAdminNotificationEmail({
        submittedAt: now,
        email: email,
        nickname: nickname,
        eventId: eventId,
        eventInfo: eventInfo,
        roles: roles,
        roleOther: roleOther,
        participationCount: participationCount,
        participationReason: participationReason,
        utmSource: utmSource,
        utmContent: utmContent,
        utmMedium: utmMedium,
        spreadsheetUrl: ss.getUrl(),
      });
    } catch (notifyErr) {
      // 通知メール失敗でも申込受付自体は成功として返す
      console.error('Admin notification email failed:', notifyErr);
    }

    return jsonResponse({ status: 'ok' });
  } catch (err) {
    return jsonResponse({ status: 'error', message: String(err) });
  }
}

/**
 * インストール型編集トリガー：
 * - 「日程マスタ」編集時：開催IDが空欄なら TGS001, TGS002... を自動採番
 * - 「申込一覧」編集時：ステータスが「承認」になったら確定メールを送信
 */
function handleStatusEdit(e) {
  if (!e || !e.range) return;

  const sheet = e.range.getSheet();
  const sheetName = sheet.getName();

  if (sheetName === SHEET_EVENTS) {
    autoAssignEventId(sheet, e.range.getRow());
    return;
  }

  if (sheetName !== SHEET_APPLIES) return;

  const row = e.range.getRow();
  const col = e.range.getColumn();

  // J列(10列目)「ステータス」かつ2行目以降のみ処理
  if (row < 2 || col !== 10) return;

  const newStatus = String(e.range.getValue() || '').trim();
  if (newStatus !== '承認') return;

  const sentCell = sheet.getRange(row, 11); // K列: 確定メール送信済
  if (String(sentCell.getValue() || '').trim() !== '') {
    // 二重送信防止
    return;
  }

  const values = sheet.getRange(row, 1, 1, 11).getValues()[0];
  const eventId = String(values[1] || '').trim();
  const nickname = String(values[2] || '').trim();
  const email = String(values[3] || '').trim();

  if (!eventId || !email) return;

  const ss = getSpreadsheet();
  const eventInfo = findEventInfo(ss, eventId);

  sendApprovedEmail({
    email: email,
    nickname: nickname,
    eventId: eventId,
    eventInfo: eventInfo,
  });

  sentCell.setValue(Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'));
}

/**
 * 日程マスタの行に開催日や会場が入力され、開催IDが空欄の場合に TGS001 形式で自動採番
 */
function autoAssignEventId(sheet, row) {
  if (row < 2) return;

  const rowValues = sheet.getRange(row, 1, 1, 4).getDisplayValues()[0];
  const currentId = String(rowValues[0] || '').trim();
  const dateLabel = String(rowValues[1] || '').trim();
  const venue = String(rowValues[3] || '').trim();

  // すでにIDが入っている、または日程・会場がまだ空なら何もしない
  if (currentId !== '' || (!dateLabel && !venue)) return;

  const lastRow = sheet.getLastRow();
  let maxNum = 0;
  const pattern = new RegExp(`^${EVENT_ID_PREFIX}(\\d+)$`, 'i');

  if (lastRow >= 2) {
    const existingIds = sheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    existingIds.forEach((r) => {
      const id = String(r[0] || '').trim();
      const match = id.match(pattern);
      if (match) {
        const num = Number(match[1]);
        if (num > maxNum) {
          maxNum = num;
        }
      }
    });
  }

  const nextId = `${EVENT_ID_PREFIX}${String(maxNum + 1).padStart(3, '0')}`;
  sheet.getRange(row, 1).setValue(`'${nextId}`);
}

function findEventInfo(ss, eventId) {
  const sheet = ss.getSheetByName(SHEET_EVENTS);
  if (!sheet || sheet.getLastRow() < 2) return null;

  const targetKey = normalizeEventIdKey(eventId);
  const displayRows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 8).getDisplayValues();
  for (let i = 0; i < displayRows.length; i++) {
    if (normalizeEventIdKey(displayRows[i][0]) === targetKey) {
      return {
        eventId: String(displayRows[i][0] || '').trim(),
        dateLabel: String(displayRows[i][1] || ''),
        time: String(displayRows[i][2] || ''),
        venue: String(displayRows[i][3] || ''),
        openChatUrl: String(displayRows[i][6] || ''),
        passcode: String(displayRows[i][7] || ''),
      };
    }
  }
  return null;
}

function sendProvisionalEmail(params) {
  const eventLine = params.eventInfo
    ? `${params.eventInfo.dateLabel} ${params.eventInfo.time}\n会場：${params.eventInfo.venue}`
    : `開催ID：${params.eventId}`;

  const roleLine = params.roleOther
    ? `${params.roles}（その他：${params.roleOther}）`
    : params.roles;

  const participationLine = params.participationCount
    ? `\n\n■ 参加回数\n${params.participationCount}` +
      (params.participationCount === '初めて' && params.participationReason
        ? `\n\n■ 参加理由\n${params.participationReason}`
        : '')
    : '';

  const subject = '【ふらっとなかめ】お申し込みありがとうございます（仮受付）';
  const body =
    `${params.nickname} さん\n\n` +
    `こんにちは、ふらっとなかめ運営です。\n` +
    `このたびはお申し込みいただき、ありがとうございます！\n\n` +
    `まずは以下の内容で仮受付をさせていただきました。\n\n` +
    `━━━━━━━━━━━━━━━━━━━━\n` +
    `■ 希望日程\n${eventLine}\n\n` +
    `■ 表示名・ニックネーム\n${params.nickname}\n\n` +
    `■ 職種\n${roleLine}${participationLine}\n` +
    `━━━━━━━━━━━━━━━━━━━━\n\n` +
    `内容や人数を確認したうえで、\n` +
    `改めて確定メールをお送りします。\n` +
    `当日連絡用のオープンチャットURLと参加コードは、\n` +
    `確定メールでお伝えします。\n\n` +
    `通常1〜2日ほどでご返信できると思いますので、\n` +
    `もう少しだけお待ちいただけると嬉しいです。\n\n` +
    `お会いできるのを楽しみにしています。\n\n` +
    `ふらっとなかめ運営`;

  MailApp.sendEmail({
    to: params.email,
    subject: subject,
    body: body,
    name: 'ふらっとなかめ運営｜ArchNurse',
  });
}

function sendAdminNotificationEmail(params) {
  const configured = String(ADMIN_NOTIFY_EMAIL || '').trim();
  const recipient = configured || Session.getEffectiveUser().getEmail();
  if (!recipient) {
    console.warn('ADMIN_NOTIFY_EMAIL is empty and effective user email could not be retrieved.');
    return;
  }

  const submittedLabel = Utilities.formatDate(
    params.submittedAt || new Date(),
    'Asia/Tokyo',
    'yyyy/MM/dd HH:mm'
  );

  const eventLine = params.eventInfo
    ? `${params.eventInfo.dateLabel} ${params.eventInfo.time}\n会場：${params.eventInfo.venue}（ID：${params.eventInfo.eventId}）`
    : `開催ID：${params.eventId}`;

  const roleLine = params.roleOther
    ? `${params.roles}（その他：${params.roleOther}）`
    : params.roles;

  const participationLine = params.participationCount
    ? `\n■ 参加回数\n${params.participationCount}` +
      (params.participationCount === '初めて' && params.participationReason
        ? `\n\n■ 参加理由\n${params.participationReason}`
        : '') +
      '\n'
    : '';

  const utmParts = [];
  if (params.utmSource) utmParts.push(`source: ${params.utmSource}`);
  if (params.utmMedium) utmParts.push(`medium: ${params.utmMedium}`);
  if (params.utmContent) utmParts.push(`content: ${params.utmContent}`);
  const utmLine = utmParts.length > 0 ? `\n■ 流入元（UTM）\n${utmParts.join(' / ')}\n` : '';

  const sheetLine = params.spreadsheetUrl
    ? `\n▼ スプレッドシート（申込一覧）を確認・承認する\n${params.spreadsheetUrl}\n`
    : '';

  const subject = `【ふらっとなかめ】新規申し込みが入りました（${params.nickname} さん）`;
  const body =
    `ふらっとなかめ参加申込フォームに新しい申し込みが入りました。\n\n` +
    `━━━━━━━━━━━━━━━━━━━━\n` +
    `■ 申込日時\n${submittedLabel}\n\n` +
    `■ 希望日程\n${eventLine}\n\n` +
    `■ 表示名・ニックネーム\n${params.nickname}\n\n` +
    `■ メールアドレス\n${params.email}\n\n` +
    `■ 職種\n${roleLine}\n` +
    `${participationLine}` +
    `${utmLine}` +
    `━━━━━━━━━━━━━━━━━━━━\n` +
    `${sheetLine}\n` +
    `内容を確認のうえ、スプレッドシートのJ列「ステータス」を「承認」に変更すると、\n` +
    `参加者へ確定メール（オープンチャットURL付き）が自動送信されます。`;

  const mailOptions = {
    to: recipient,
    subject: subject,
    body: body,
    name: 'ふらっとなかめ申込通知',
  };
  if (params.email) {
    mailOptions.replyTo = params.email;
  }

  MailApp.sendEmail(mailOptions);
}

function sendApprovedEmail(params) {
  const eventLine = params.eventInfo
    ? `${params.eventInfo.dateLabel} ${params.eventInfo.time}\n会場：${params.eventInfo.venue}`
    : `開催ID：${params.eventId}`;
  const openChatUrl = params.eventInfo ? params.eventInfo.openChatUrl : '（運営より別途ご案内します）';
  const passcode = params.eventInfo ? params.eventInfo.passcode : '（なし）';

  const subject = '【ふらっとなかめ】ご参加確定のお知らせ（オープンチャットのご案内）';
  const body =
    `${params.nickname} さん\n\n` +
    `お申し込みいただいた「ふらっとなかめ」へのご参加が確定いたしました！\n\n` +
    `まずは下記より、当日連絡用のオープンチャットへご参加ください。\n` +
    `オープンチャットには、当日の場所の詳細や注意事項などをまとめております。\n` +
    `開催前に自己紹介などもして交流できます。\n\n` +
    `━━━━━━━━━━━━━━━━━━━━\n` +
    `■ 開催概要\n${eventLine}\n\n` +
    `■ 当日連絡用オープンチャット\n${openChatUrl}\n` +
    `■ 参加コード\n${passcode}\n` +
    `━━━━━━━━━━━━━━━━━━━━\n\n` +
    `当日お会いできるのを楽しみにしています。\n\n` +
    `ふらっとなかめ運営`;

  MailApp.sendEmail({
    to: params.email,
    subject: subject,
    body: body,
    name: 'ふらっとなかめ運営｜ArchNurse',
  });
}

/**
 * 時間主導型トリガー（毎日18:00〜19:00実行）：
 * 開催日の7日前・1日前に、ステータスが「承認」の参加者へリマインドメールを自動送信
 */
function sendReminderEmails() {
  const ss = getSpreadsheet();
  const eventsSheet = ss.getSheetByName(SHEET_EVENTS);
  const appliesSheet = ss.getSheetByName(SHEET_APPLIES);
  if (!eventsSheet || !appliesSheet || eventsSheet.getLastRow() < 2 || appliesSheet.getLastRow() < 2) {
    return;
  }

  ensureReminderHeaders(appliesSheet);

  const today = getTodayJstStart();
  const msPerDay = 24 * 60 * 60 * 1000;

  // 日程マスタを開催IDキーでマップ化
  const eventMap = {};
  const eventDisplayRows = eventsSheet
    .getRange(2, 1, eventsSheet.getLastRow() - 1, 8)
    .getDisplayValues();
  eventDisplayRows.forEach((row) => {
    const rawId = String(row[0] || '').trim();
    const key = normalizeEventIdKey(rawId);
    if (!key) return;
    eventMap[key] = {
      eventId: rawId,
      dateLabel: String(row[1] || ''),
      time: String(row[2] || ''),
      venue: String(row[3] || ''),
      openChatUrl: String(row[6] || ''),
      passcode: String(row[7] || ''),
      eventDate: parseEventDateFromLabel(String(row[1] || ''), today),
    };
  });

  const numRows = appliesSheet.getLastRow() - 1;
  const applyRows = appliesSheet.getRange(2, 1, numRows, 16).getDisplayValues();
  const nowLabel = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm');

  for (let i = 0; i < applyRows.length; i++) {
    const row = applyRows[i];
    const rowIndex = i + 2;
    const eventKey = normalizeEventIdKey(row[1]);
    const nickname = String(row[2] || '').trim();
    const email = String(row[3] || '').trim();
    const status = String(row[9] || '').trim();    // J列
    const weekSent = String(row[14] || '').trim(); // O列
    const daySent = String(row[15] || '').trim();  // P列

    if (status !== '承認' || !email || !eventKey) continue;
    const eventInfo = eventMap[eventKey];
    if (!eventInfo || !eventInfo.eventDate) continue;

    const diffDays = Math.round((eventInfo.eventDate.getTime() - today.getTime()) / msPerDay);

    if (diffDays === 7 && weekSent === '') {
      sendOneWeekReminderEmail({
        email: email,
        nickname: nickname,
        eventId: eventInfo.eventId,
        eventInfo: eventInfo,
      });
      appliesSheet.getRange(rowIndex, 15).setValue(nowLabel);
    } else if (diffDays === 1 && daySent === '') {
      sendOneDayReminderEmail({
        email: email,
        nickname: nickname,
        eventId: eventInfo.eventId,
        eventInfo: eventInfo,
      });
      appliesSheet.getRange(rowIndex, 16).setValue(nowLabel);
    }
  }
}

function ensureReminderHeaders(appliesSheet) {
  const oHeader = String(appliesSheet.getRange(1, 15).getDisplayValue() || '').trim();
  const pHeader = String(appliesSheet.getRange(1, 16).getDisplayValue() || '').trim();
  if (!oHeader) appliesSheet.getRange(1, 15).setValue('1週間前リマインド送信済');
  if (!pHeader) appliesSheet.getRange(1, 16).setValue('前日リマインド送信済');
}

function ensureParticipationHeaders(appliesSheet) {
  const gHeader = String(appliesSheet.getRange(1, 7).getDisplayValue() || '').trim();
  const hHeader = String(appliesSheet.getRange(1, 8).getDisplayValue() || '').trim();
  if (!gHeader) appliesSheet.getRange(1, 7).setValue('参加回数');
  if (!hHeader) appliesSheet.getRange(1, 8).setValue('参加理由');
}

function getTodayJstStart() {
  const ymd = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd').split('-');
  return new Date(Number(ymd[0]), Number(ymd[1]) - 1, Number(ymd[2]));
}

function parseEventDateFromLabel(dateLabel, today) {
  const s = String(dateLabel || '').trim();
  if (!s) return null;

  // 例: 2026年1月18日（日） / 2026/01/18 / 2026-1-18
  let match = s.match(/(\d{4})\s*[年\/\-]\s*(\d{1,2})\s*[月\/\-]\s*(\d{1,2})/);
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }

  // 例: 1月18日（日）（年省略時）
  match = s.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (match) {
    const baseYear = today ? today.getFullYear() : new Date().getFullYear();
    const candidate = new Date(baseYear, Number(match[1]) - 1, Number(match[2]));
    if (today && (candidate.getTime() - today.getTime()) < -180 * 24 * 60 * 60 * 1000) {
      candidate.setFullYear(baseYear + 1);
    }
    return candidate;
  }

  return null;
}

function sendOneWeekReminderEmail(params) {
  const eventLine = params.eventInfo
    ? `${params.eventInfo.dateLabel} ${params.eventInfo.time}\n会場：${params.eventInfo.venue}`
    : `開催ID：${params.eventId}`;
  const openChatUrl = params.eventInfo ? params.eventInfo.openChatUrl : '（運営より別途ご案内します）';
  const passcode = params.eventInfo ? params.eventInfo.passcode : '（なし）';

  const subject = '【ふらっとなかめ】いよいよ来週です（開催1週間前のご案内）';
  const body =
    `${params.nickname} さん\n\n` +
    `こんにちは\n` +
    `ふらっとなかめ運営です\n\n` +
    `「ふらっとなかめ」の開催まで\n` +
    `あと1週間になりました！\n\n` +
    `当日お会いできる日が近づいてきて\n` +
    `運営メンバーも楽しみにしています\n\n` +
    `改めて開催情報をお送りします\n\n` +
    `━━━━━━━━━━━━━━━━━━━━\n` +
    `■ 開催概要\n${eventLine}\n\n` +
    `■ 当日連絡用オープンチャット\n${openChatUrl}\n` +
    `■ 参加コード\n${passcode}\n` +
    `━━━━━━━━━━━━━━━━━━━━\n\n` +
    `まだオープンチャットに入られていない方は\n` +
    `当日の連絡にも使いますので\n` +
    `お時間のあるときにのぞいてみてください\n\n` +
    `万が一体調不良などでキャンセルされる場合は\n` +
    `このメールへの返信かオープンチャットで\n` +
    `キャンセルの旨をご連絡ください\n\n` +
    `来週お会いできるのを楽しみにしています\n\n` +
    `ふらっとなかめ運営`;

  MailApp.sendEmail({
    to: params.email,
    subject: subject,
    body: body,
    name: 'ふらっとなかめ運営｜ArchNurse',
  });
}

function sendOneDayReminderEmail(params) {
  const eventLine = params.eventInfo
    ? `${params.eventInfo.dateLabel} ${params.eventInfo.time}\n会場：${params.eventInfo.venue}`
    : `開催ID：${params.eventId}`;
  const openChatUrl = params.eventInfo ? params.eventInfo.openChatUrl : '（運営より別途ご案内します）';
  const passcode = params.eventInfo ? params.eventInfo.passcode : '（なし）';

  const subject = '【ふらっとなかめ】いよいよ明日です 当日のご案内';
  const body =
    `${params.nickname} さん\n\n` +
    `こんばんは\n` +
    `ふらっとなかめ運営です\n\n` +
    `いよいよ明日\n` +
    `「ふらっとなかめ」の開催日です！\n\n` +
    `改めて明日の場所と時間をお送りします\n\n` +
    `━━━━━━━━━━━━━━━━━━━━\n` +
    `■ 開催概要\n${eventLine}\n\n` +
    `■ 当日連絡用オープンチャット\n${openChatUrl}\n` +
    `■ 参加コード\n${passcode}\n` +
    `━━━━━━━━━━━━━━━━━━━━\n\n` +
    `当日の道に迷われた場合や\n` +
    `少し遅れそうなときは\n` +
    `オープンチャットでお気軽にご連絡ください\n\n` +
    `万が一体調不良などでキャンセルされる場合は\n` +
    `このメールへの返信かオープンチャットで\n` +
    `キャンセルの旨をご連絡ください\n\n` +
    `肩の力を抜いて\n` +
    `ふらっと来ていただけたら嬉しいです\n\n` +
    `明日お会いできるのを楽しみにしています\n\n` +
    `ふらっとなかめ運営`;

  MailApp.sendEmail({
    to: params.email,
    subject: subject,
    body: body,
    name: 'ふらっとなかめ運営｜ArchNurse',
  });
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
