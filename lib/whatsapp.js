import { notificationBudget } from './notification-limit.js';

// Shared Vercel notification handler. No credentials are read in the browser.
export function notificationHandler({ fields, templateEnv, defaultTemplate, includeMessageId = false }) {
  return async function handler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader?.('Allow', 'POST');
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Invalid request body' });
    }

    const values = [];
    for (const field of fields) {
      const value = body[field];
      if (field === 'notes' && (value == null || value === '')) {
        values.push('None');
        continue;
      }
      if (typeof value !== 'string' && typeof value !== 'number') {
        return res.status(400).json({ error: 'Missing or invalid ' + field });
      }
      // WhatsApp template parameters must not contain raw newlines or tabs.
      const normalized = String(value).trim().replace(/\s+/g, ' ');
      if (!normalized || normalized.length > 1024) {
        return res.status(400).json({ error: 'Missing or invalid ' + field });
      }
      if (field === 'phone' && !/^\+?[0-9() .-]{7,25}$/.test(normalized)) {
        return res.status(400).json({ error: 'Invalid phone' });
      }
      values.push(normalized);
    }

    const token = process.env.META_ACCESS_TOKEN;
    const phoneId = process.env.META_PHONE_NUMBER_ID;
    const owner = process.env.OWNER_WHATSAPP;
    const version = process.env.META_GRAPH_API_VERSION || 'v22.0';
    if (!token || !/^\d+$/.test(phoneId || '') || !/^\d{7,15}$/.test(owner || '') || !/^v\d+\.\d+$/.test(version)) {
      return res.status(503).json({ error: 'WhatsApp notifications are not configured yet.' });
    }

    const budget = await notificationBudget(req);
    if (budget.status !== 200) {
      res.setHeader?.('Retry-After', String(budget.retry));
      res.setHeader?.('Cache-Control', 'no-store');
      return res.status(budget.status).json({ error: budget.status === 429
        ? 'Too many requests. Try again later.' : 'Notification service temporarily unavailable.' });
    }

    try {
      const response = await fetch('https://graph.facebook.com/' + version + '/' + phoneId + '/messages', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: owner,
          type: 'template',
          template: {
            name: process.env[templateEnv] || defaultTemplate,
            language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en' },
            components: [{
              type: 'body',
              parameters: values.map(text => ({ type: 'text', text })),
            }],
          },
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        return res.status(502).json({ error: 'WhatsApp notification failed.' });
      }
      const result = await response.json();
      return res.status(200).json(includeMessageId
        ? { success: true, messageId: result.messages?.[0]?.id }
        : { success: true });
    } catch {
      return res.status(500).json({ error: 'Notification service error.' });
    }
  };
}
