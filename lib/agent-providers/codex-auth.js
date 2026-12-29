// Shared helpers for parsing ~/.codex/auth.json and matching/syncing
// ~/.codex-switcher/accounts.json entries without exposing credentials.

function nonEmpty(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function safeCodexDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function decodeJwtPayload(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const parsed = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function codexAuthKind(auth) {
  const type = auth && auth.type;
  if (type === 'chat_g_p_t' || type === 'chatgpt') return 'chatgpt';
  if (type === 'api_key' || (auth && typeof auth.key === 'string')) return 'api_key';
  return 'unknown';
}

export function extractCodexClaims(tokenObj) {
  if (!tokenObj || typeof tokenObj !== 'object') {
    return {
      accountId: null,
      email: null,
      planType: null,
      subscriptionExpiresAt: null,
      name: null,
    };
  }
  const idClaims = decodeJwtPayload(tokenObj.id_token) || {};
  const accessClaims = decodeJwtPayload(tokenObj.access_token) || {};
  const idAuth = idClaims['https://api.openai.com/auth'] && typeof idClaims['https://api.openai.com/auth'] === 'object'
    ? idClaims['https://api.openai.com/auth']
    : {};
  const accessAuth = accessClaims['https://api.openai.com/auth'] && typeof accessClaims['https://api.openai.com/auth'] === 'object'
    ? accessClaims['https://api.openai.com/auth']
    : {};
  const accessProfile = accessClaims['https://api.openai.com/profile'] && typeof accessClaims['https://api.openai.com/profile'] === 'object'
    ? accessClaims['https://api.openai.com/profile']
    : {};

  const accountId = nonEmpty(tokenObj.account_id)
    || nonEmpty(idAuth.chatgpt_account_id)
    || nonEmpty(idClaims.chatgpt_account_id)
    || nonEmpty(idClaims.account_id)
    || nonEmpty(accessAuth.chatgpt_account_id)
    || nonEmpty(idClaims.sub)
    || nonEmpty(accessClaims.sub)
    || null;
  const email = nonEmpty(idClaims.email)
    || nonEmpty(accessProfile.email)
    || nonEmpty(accessClaims.email)
    || null;
  const planType = nonEmpty(idAuth.chatgpt_plan_type)
    || nonEmpty(idClaims.chatgpt_plan_type)
    || nonEmpty(accessAuth.chatgpt_plan_type)
    || null;
  const subscriptionExpiresAt = safeCodexDate(
    idAuth.chatgpt_subscription_active_until || accessAuth.chatgpt_subscription_active_until,
  );
  const name = email
    || nonEmpty(idClaims.name)
    || nonEmpty(accessProfile.name)
    || null;

  return {
    accountId,
    email,
    planType,
    subscriptionExpiresAt,
    name,
  };
}

export function accountAuthIdentity(auth) {
  return extractCodexClaims(auth).accountId;
}

export function parseCodexAuthFile(rawAuth) {
  if (!rawAuth || typeof rawAuth !== 'object') return null;
  const lastRefresh = safeCodexDate(rawAuth.last_refresh);
  const tokens = rawAuth.tokens && typeof rawAuth.tokens === 'object' ? rawAuth.tokens : null;

  if (tokens) {
    const idToken = nonEmpty(tokens.id_token);
    const accessToken = nonEmpty(tokens.access_token);
    const refreshToken = nonEmpty(tokens.refresh_token);
    if (accessToken || idToken || refreshToken) {
      const claims = extractCodexClaims(tokens);
      return {
        authKind: 'chatgpt',
        accountId: claims.accountId,
        email: claims.email,
        name: claims.name || (claims.accountId ? `Codex · ${claims.accountId.slice(0, 8)}` : 'OpenAI 官方'),
        planType: claims.planType,
        subscriptionExpiresAt: claims.subscriptionExpiresAt,
        lastRefresh,
        tokens: {
          id_token: idToken,
          access_token: accessToken,
          refresh_token: refreshToken,
          account_id: nonEmpty(tokens.account_id) || claims.accountId || null,
        },
      };
    }
  }

  const apiKey = nonEmpty(rawAuth.OPENAI_API_KEY);
  if (apiKey) {
    return {
      authKind: 'api_key',
      accountId: null,
      email: null,
      name: 'OpenAI API Key',
      planType: null,
      subscriptionExpiresAt: null,
      lastRefresh,
      apiKey,
    };
  }

  return null;
}

export function codexAuthMatchesAccount(parsedLocalAuth, storedAccount) {
  if (!parsedLocalAuth || !storedAccount || typeof storedAccount !== 'object') return false;
  const storedAuth = storedAccount.auth_data;
  const storedKind = codexAuthKind(storedAuth);

  if (parsedLocalAuth.authKind === 'chatgpt' && storedKind === 'chatgpt') {
    const localId = parsedLocalAuth.accountId;
    const storedId = accountAuthIdentity(storedAuth);
    if (localId && storedId) return localId === storedId;
    const localEmail = nonEmpty(parsedLocalAuth.email)?.toLowerCase();
    const storedEmail = nonEmpty(storedAccount.email || extractCodexClaims(storedAuth).email)?.toLowerCase();
    if (localEmail && storedEmail) return localEmail === storedEmail;
    return false;
  }

  if (parsedLocalAuth.authKind === 'api_key' && storedKind === 'api_key') {
    const storedKey = nonEmpty(storedAuth?.key);
    return Boolean(parsedLocalAuth.apiKey && storedKey && parsedLocalAuth.apiKey === storedKey);
  }

  return false;
}

export function findMatchingCodexAccount(parsedLocalAuth, accounts) {
  if (!parsedLocalAuth || !Array.isArray(accounts)) return null;
  return accounts.find((account) => codexAuthMatchesAccount(parsedLocalAuth, account)) || null;
}

export function buildCodexSwitcherAccountFromAuth(parsedLocalAuth, { id, nowIso = new Date().toISOString() } = {}) {
  return {
    id,
    name: parsedLocalAuth.name,
    email: parsedLocalAuth.email || null,
    plan_type: parsedLocalAuth.planType || null,
    subscription_expires_at: parsedLocalAuth.subscriptionExpiresAt || null,
    auth_mode: 'chat_g_p_t',
    auth_data: {
      type: 'chat_g_p_t',
      id_token: parsedLocalAuth.tokens.id_token || null,
      access_token: parsedLocalAuth.tokens.access_token || null,
      refresh_token: parsedLocalAuth.tokens.refresh_token || null,
      account_id: parsedLocalAuth.tokens.account_id || parsedLocalAuth.accountId || null,
    },
    created_at: nowIso,
    last_used_at: parsedLocalAuth.lastRefresh || nowIso,
  };
}
