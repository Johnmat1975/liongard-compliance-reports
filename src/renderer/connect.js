// S0 Connect (first run, and Settings › Change key). The Ops Portal's 3-step card (OP:renderer/index.html steps 1-3,
// home.js setMode), with step 3 changed to "Start your first report" (UX §2, Step 0).
//   No key:                 only this screen opens (AC-01). No demo mode.
//   Encryption unavailable: the reason is shown up front; main refuses to save the key, and says why (Screens S0).
//   Connected:              steps 1 and 2 collapse to a tick and a one-line summary; step 3 is the obvious next thing.
// The access secret is never kept in the page after the attempt, and the key never comes back from main (AC-02).
// v0.1 review B4 (security S4): the access key is masked like the secret, so it can't be read off a screen share during
// onboarding. Each field has a Show/Hide button (aria-pressed); both go back to masked after every attempt.
'use strict';

(function () {
  const { h, btn, banner, icon, announce, errorText, go, fill, put } = window.App;

  async function render(view, params, nav) {
    const s = nav.settings;
    const editing = !!(params.edit && s.hasKey);
    const connected = s.hasKey && !editing;
    // U9: an MSP who already has drafts or reports here isn't starting out: Home is the primary next step.
    let returning = false;
    if (connected) {
      try { returning = ((await window.lgcr.data.info()) || {}).clients.some(c => c.reports > 0); } catch {}
      if (!nav.alive()) return;
    }

    const status = h('p', { class: 'app-status', id: 'keyStatus', role: 'status' });
    const say = (text, kind) => { status.textContent = text; status.className = `app-status${kind ? ` is-${kind}` : ''}`; };

    // Step 1: instance (the part before .app.liongard.com).
    const instance = h('input', { id: 'instance', name: 'instance', required: true, spellcheck: 'false', autocomplete: 'off', 'aria-describedby': 'instanceHelp', placeholder: 'for example eu1', value: s.synth ? '' : (s.instance || '') });
    const step1 = h('li', { class: 'app-step', id: 'step1' },
      h('span', { class: 'app-step-n', 'aria-hidden': 'true' }, connected ? icon('check') : '1'),
      h('div', { class: 'app-step-b' },
        h('h2', { text: 'Your Liongard instance' }),
        connected ? h('p', { class: 'app-step-done', text: s.synth ? 'Synthetic data (development only): no Liongard instance is used.' : `${s.instance}.app.liongard.com` })
          : h('div', { class: 'app-fields' },
            h('label', { for: 'instance', text: 'Instance' }),
            h('div', { class: 'app-inst' }, instance, h('span', { class: 'app-inst-sfx', 'aria-hidden': 'true', text: '.app.liongard.com' })),
            h('p', { class: 'app-hint', id: 'instanceHelp', text: 'The part of your Liongard sign-in address before .app.liongard.com, such as us1, eu1 or au1.' }))));

    // Step 2: read-only access key and secret. Paste and password managers work (WCAG 3.3.8).
    const accessKey = h('input', { id: 'accessKey', name: 'accessKey', type: 'password', required: true, spellcheck: 'false', autocomplete: 'off' });
    const accessSecret = h('input', { id: 'accessSecret', name: 'accessSecret', type: 'password', required: true, autocomplete: 'off' });
    // A masked field with a Show/Hide toggle: a real button, named for its field, saying its state with aria-pressed.
    const toggles = [];
    const masked = (input, name) => {
      const t = h('button', { type: 'button', class: 'app-btn app-btn--secondary app-reveal', 'aria-pressed': 'false', 'aria-controls': input.id, 'aria-label': `Show ${name}`, text: 'Show' });
      const set = show => { input.type = show ? 'text' : 'password'; t.setAttribute('aria-pressed', String(show)); t.textContent = show ? 'Hide' : 'Show'; t.setAttribute('aria-label', `${show ? 'Hide' : 'Show'} ${name}`); };
      t.addEventListener('click', () => { set(input.type === 'password'); input.focus(); });
      toggles.push(() => set(false));
      return h('div', { class: 'app-secret' }, input, t);
    };
    const maskAll = () => toggles.forEach(f => f());
    const save = btn(editing ? 'Save and test' : 'Connect', null, { kind: 'primary', type: 'submit', id: 'saveKey' });
    const lastTest = s.lastTest ? `${s.lastTest.environments} client${s.lastTest.environments === 1 ? '' : 's'} visible when last tested, ${window.LGCR_STATUS.ageText(s.lastTest.at)}.` : '';
    const step2 = h('li', { class: 'app-step', id: 'step2' },
      h('span', { class: 'app-step-n', 'aria-hidden': 'true' }, connected ? icon('check') : '2'),
      h('div', { class: 'app-step-b' },
        h('h2', { text: 'Read-only access key' }),
        connected ? h('p', { class: 'app-step-done', text: s.synth ? 'No key needed for synthetic data.' : `Key saved, encrypted on this computer. ${lastTest}` })
          : h('div', { class: 'app-fields' },
            h('div', { class: 'app-grid2' },
              h('div', null, h('label', { for: 'accessKey', text: 'Access key' }), masked(accessKey, 'access key')),
              h('div', null, h('label', { for: 'accessSecret', text: 'Access secret' }), masked(accessSecret, 'access secret'))),
            h('p', { class: 'app-hint', text: 'Create a read-only access key in Liongard, under your account settings in API keys.' }),
            h('p', { class: 'app-hint app-safe' }, icon('lock'), h('span', { text: 'The key is stored encrypted on this computer and is only ever sent to Liongard. The app never changes anything in Liongard.' })),
            h('div', { class: 'app-actions' }, save, editing ? btn('Cancel', () => go('settings')) : null)),
        status));

    // Step 3: start the first report (locked until connected).
    const startBtn = btn(returning ? 'Start a new report' : 'Start your first report', () => window.App.newReport(), { kind: connected && !returning ? 'primary' : 'secondary', id: 'startFirst', icon: 'plus' });
    if (!connected) { startBtn.disabled = true; startBtn.setAttribute('aria-describedby', 'step3Help'); }
    const homeBtn = connected ? btn('Go to Home', () => go('home'), { kind: returning ? 'primary' : 'secondary', id: 'goHome', icon: returning ? 'home' : null }) : null;
    const step3 = editing ? null : h('li', { class: `app-step${connected ? ' is-next' : ''}${returning ? ' is-plain' : ''}`, id: 'step3' },
      returning ? h('span', { class: 'app-step-n', 'aria-hidden': 'true' }, icon('check')) : h('span', { class: 'app-step-n', 'aria-hidden': 'true', text: '3' }),
      h('div', { class: 'app-step-b' },
        h('h2', { text: returning ? 'Ready to work' : 'Start your first report' }),
        h('p', { class: 'app-hint', id: 'step3Help', text: returning ? 'Your drafts and issued reports are on Home. Start a new report from there or from the menu.'
          : connected ? 'Pick a client (a Liongard environment), answer a few questions about it, and the app recommends the frameworks to report on.' : 'Unlocks once you’re connected.' }),
        h('div', { class: 'app-actions' }, returning ? [homeBtn, startBtn] : [startBtn, homeBtn])));

    // Encryption unavailable: say so before the user types a key (Screens S0).
    const enc = s.encryption === false ? banner('warn', 'This computer can’t keep a key or reports safely.',
      'Secure storage (macOS Keychain or Windows DPAPI) isn’t available to the app. The key can’t be saved, and no profile, draft or report can be saved either. Nothing is ever written in plain text.') : null;

    const form = h('form', { id: 'keyForm', class: 'app-steps-form', novalidate: true, autocomplete: 'off' }, h('ol', { class: 'app-setup-steps' }, step1, step2, step3));
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      if (connected) return;
      const missing = [[instance, 'the instance'], [accessKey, 'the access key'], [accessSecret, 'the access secret']].filter(([el]) => !el.value.trim());
      if (missing.length) {
        say(`Enter ${missing.map(m => m[1]).join(', ')}.`, 'error');
        missing.forEach(([el]) => el.setAttribute('aria-invalid', 'true'));
        missing[0][0].focus();
        return;
      }
      [instance, accessKey, accessSecret].forEach(el => el.removeAttribute('aria-invalid'));
      save.disabled = true;
      maskAll();
      say('Testing the key with Liongard…');
      try {
        const r = await window.lgcr.conn.saveKey({ instance: instance.value.trim().toLowerCase(), accessKey: accessKey.value.trim(), accessSecret: accessSecret.value });
        accessSecret.value = ''; accessKey.value = '';
        announce(`Connected. The key can see ${r.environments} client${r.environments === 1 ? '' : 's'}.`);
        await go('connect', {}, { replace: true });
        const next = document.getElementById('startFirst');
        if (next) next.focus();
      } catch (err) {
        accessSecret.value = '';
        say(errorText(err), 'error');
        save.disabled = false;
      }
    });

    const title = editing ? 'Change instance or key' : connected ? 'You’re connected' : 'Connect to Liongard';
    const lead = editing ? 'Saving a key for a different instance forgets the client you picked. Reports already saved stay on this computer.'
      : connected ? (returning ? 'Liongard is connected, and your reports are on this computer.' : 'Liongard is connected. Next: pick a client and start a report.')
        : 'Three steps, about two minutes. The app only reads from Liongard. It never changes anything there.';
    put(view, h('section', { class: `app-setup${connected ? ' is-connected' : ''}`, 'aria-labelledby': 'screenTitle' },
      h('div', { class: 'app-setup-h' }, h('h1', { id: 'screenTitle', tabindex: '-1', text: title }), h('p', { class: 'app-lead', text: lead })),
      enc, form));
    if (!connected && !instance.value) setTimeout(() => { if (nav.alive() && document.activeElement === document.body) instance.focus(); }, 0);
  }

  window.App.register('connect', { title: 'Connect to Liongard', needs: 'none', render });
})();
