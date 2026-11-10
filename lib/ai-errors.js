const STATUS_MESSAGES = {
  400: 'провайдер отклонил запрос (BadRequest) — проверьте имя модели и параметры профиля',
  401: 'провайдер не принял ключ API (Unauthorized) — ключ неверный или не задан',
  402: 'у провайдера ИИ закончились деньги или лимиты (Payment Required) — пополните баланс или переключитесь на другую модель',
  403: 'провайдер запретил доступ (Forbidden) — ключ не даёт права на эту модель',
  404: 'модель не найдена у провайдера (NotFound) — проверьте имя модели и base_url',
  408: 'провайдер ответил таймаутом (Request Timeout) — повторите позже',
  413: 'провайдер отклонил запрос: слишком длинный текст (Payload Too Large)',
  422: 'провайдер отклонил параметры запроса (Unprocessable Entity)',
  429: 'превышен лимит запросов у провайдера (Too Many Requests) — подождите и повторите или смените модель',
  500: 'внутренняя ошибка у провайдера ИИ (Internal Server Error) — повторите позже',
  502: 'провайдер ИИ недоступен (Bad Gateway) — повторите позже',
  503: 'модель провайдера перегружена или недоступна (Service Unavailable) — повторите позже',
  504: 'провайдер ИИ не ответил вовремя (Gateway Timeout) — повторите позже',
};

function extractUpstreamDetail(text) {
  if (!text) return '';
  let msg = '';
  try {
    const data = JSON.parse(text);
    msg = (data && data.error && (data.error.message || data.error.code))
      || (typeof data && typeof data.message === 'string' ? data.message : '');
    if (!msg && data && typeof data.status === 'object' && data.status) msg = data.status.message || '';
  } catch {
    msg = text;
  }
  msg = String(msg || '').replace(/\s+/g, ' ').trim();
  if (!msg) return '';
  if (/^<!doctype|^<html/i.test(msg)) return '';
  return msg.length > 200 ? msg.slice(0, 200) + '…' : msg;
}

function aiHttpErrorText(status, detail) {
  const base = STATUS_MESSAGES[status] || `провайдер ИИ вернул ошибку ${status}`;
  return detail ? `${base}. Провайдер: ${detail}` : base;
}

async function aiHttpErrorFromResponse(res) {
  const detail = extractUpstreamDetail(await res.text().catch(() => ''));
  return new Error(aiHttpErrorText(res.status, detail));
}

module.exports = { aiHttpErrorText, aiHttpErrorFromResponse, aiHttpErrorDetail: extractUpstreamDetail };
