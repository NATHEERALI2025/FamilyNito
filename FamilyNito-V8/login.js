'use strict';

const notice = document.getElementById('notice');

function showNotice(message) {
  notice.textContent = message;
  notice.hidden = false;
}

function attachForm(formId, path, fields, onSuccess, factorPrefix) {
  const form = document.getElementById(formId);
  const inputs = Object.fromEntries(Object.entries(fields).map(([field, id]) => [field, document.getElementById(id)]));
  const factor = factorPrefix && document.getElementById(`${factorPrefix}-factor`);
  const factorGroup = factorPrefix && document.getElementById(`${factorPrefix}-factor-group`);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    notice.hidden = true;
    const payload = Object.fromEntries(Object.entries(inputs).map(([field, input]) => [field, input.value]));
    if (factor && !factorGroup.hidden) payload.factor = factor.value.trim();
    if (payload.code) payload.code = payload.code.trim();
    try {
      const response = await fetch(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-FamilyNito': '1' },
        body: JSON.stringify(payload), credentials: 'same-origin',
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok) {
        form.reset();
        return onSuccess(result);
      }
      if (factor && ['mfaRequired', 'invalidMfa'].includes(result.code)) {
        factorGroup.hidden = false;
        factor.required = true;
        factor.value = '';
        factor.focus();
      } else if (inputs.factor && ['mfaRequired', 'invalidMfa'].includes(result.code)) {
        inputs.factor.value = '';
        inputs.factor.focus();
      } else {
        if (factor) {
          factorGroup.hidden = true;
          factor.required = false;
          factor.value = '';
        }
        const input = inputs.password || inputs.factor || Object.values(inputs)[0];
        if (input) {
          input.value = '';
          input.focus();
        }
      }
      showNotice(result.error || 'تعذر إتمام الطلب.');
    } catch {
      showNotice('تعذر الاتصال بخدمة FamilyNito.');
    } finally { button.disabled = false; }
  });
}

const openHome = () => {
  const phoneEntry = location.hash === '#phone-pairing' || /[?&]view=mobile(?:&|$)/.test(location.search);
  location.replace(phoneEntry ? '/?view=mobile' : '/');
};

const openOwnerHome = () => {
  if (!/^#router-devices-(?:connected|offline|recent)$/.test(location.hash)) return openHome();
  const current = new URLSearchParams(location.search);
  const query = new URLSearchParams(current.get('view') === 'mobile' ? 'view=mobile' : '');
  const find = current.get('find');
  if (/^[a-f0-9]{2}[:-]?[a-f0-9]{2}$/i.test(find)) query.set('find', find);
  location.replace((query.size ? '/?' + query : '/') + location.hash);
};

function initializeLogin() {
  attachForm('owner-login', '/api/login', { password: 'owner-password' }, openOwnerHome, 'owner');
  attachForm('invite-login', '/api/join', { code: 'invite-code' }, openHome, 'invite');
  if (location.hash === '#phone-pairing') {
    document.getElementById('invite-code').inputMode = 'numeric';
    const pairing = document.getElementById('phone-pairing-details');
    if (pairing) pairing.open = true;
  }
  attachForm('delegate-login', '/api/delegate/login', { loginId: 'delegate-id', password: 'delegate-password', factor: 'delegate-factor' }, openHome);
  attachForm('delegate-enrollment-logout', '/api/logout', {}, openHome);
  attachForm('owner-recovery', '/api/recover', { recoveryCode: 'recovery-code', newPassword: 'new-owner-password' }, () => {
    const factor = document.getElementById('owner-factor');
    document.getElementById('owner-factor-group').hidden = true;
    factor.required = false;
    factor.value = '';
    showNotice('تغيّرت كلمة المرور. سجّل الدخول بالكلمة الجديدة، ثم أنشئ رموز استعادة جديدة.');
    document.getElementById('owner-password').focus();
  });

  const delegateBegin = document.getElementById('delegate-begin');
  const delegateConfirm = document.getElementById('delegate-confirm');
  const delegateSecret = document.getElementById('delegate-secret');
  const delegateChallenge = document.getElementById('delegate-challenge');

  attachForm('delegate-begin', '/api/delegate/enrollment/begin', { password: 'delegate-new-password' }, (result) => {
    delegateChallenge.value = result.challenge;
    delegateSecret.value = result.secret;
    delegateBegin.hidden = true;
    delegateConfirm.hidden = false;
    document.getElementById('delegate-enroll-factor').focus();
  });

  attachForm('delegate-confirm', '/api/delegate/enrollment/confirm', { challenge: 'delegate-challenge', factor: 'delegate-enroll-factor' }, (result) => {
    delegateChallenge.value = '';
    delegateSecret.value = '';
    delegateConfirm.hidden = true;
    document.getElementById('delegate-ready-id').value = result.loginId;
    document.getElementById('delegate-ready').hidden = false;
    document.getElementById('delegate-ready-id').focus();
  });

  document.getElementById('delegate-restart').addEventListener('click', () => {
    delegateChallenge.value = '';
    delegateSecret.value = '';
    delegateConfirm.reset();
    delegateConfirm.hidden = true;
    delegateBegin.hidden = false;
    document.getElementById('delegate-new-password').focus();
  });

  showDelegateEnrollment();
}

async function showDelegateEnrollment() {
  try {
    const response = await fetch('/api/delegate/enrollment', { method: 'GET', cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok || !(await response.json()).enrollment) return;
    for (const element of document.querySelectorAll('[data-normal-login]')) element.hidden = true;
    document.getElementById('delegate-enrollment').hidden = false;
    document.getElementById('delegate-new-password').focus();
  } catch {
    // The regular login forms can still retry when the server is reachable.
  }
}

const ownerSetup = document.body.dataset.ownerSetup;
if (ownerSetup === 'local') {
  attachForm('owner-setup-form', '/api/owner/setup', {
    password: 'owner-setup-password', confirmation: 'owner-setup-confirmation',
  }, openHome);
  document.getElementById('owner-setup-password').focus();
} else if (!ownerSetup) {
  initializeLogin();
}
