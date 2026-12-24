// Test only: a fake with the shape of Stape's documented API and cookies. Its strings are made up on this machine and go
// nowhere. `?all` keeps the answer for all subdomains, `?silent` never brings the standard TCF interface.
{
  const asked = new URL(document.currentScript.src).searchParams;
  const listeners = { ready: [], change: [] };
  const cmp = (window.__stapeCmp = { on: (event, fn) => { listeners[event].push(fn); if (event === 'ready' && decision) fn(decision); } });
  const scope = asked.has('all') ? `; Domain=${location.hostname.split('.').slice(1).join('.')}` : '';
  const keep = (name, value) => { document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; SameSite=Lax; Max-Age=3600${scope}`; };
  const kept = (name) => decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? '');
  let decision = null;
  let data = { cmpId: 506, gdprApplies: true, isServiceSpecific: true, cmpStatus: 'loading' };
  const heard = [];

  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const bin = (n, length) => Math.floor(n).toString(2).padStart(length, '0');
  const pack = (bits) => bits.padEnd(Math.ceil(bits.length / 6) * 6, '0').match(/.{6}/g).map((six) => chars[parseInt(six, 2)]).join('');
  const list = (ids) => `${bin(9, 16)}0${Array.from({ length: 9 }, (_, i) => Number(ids.includes(i + 1))).join('')}`;
  const string = ({ purposes, vendors }) => {
    const day = Math.floor(Date.now() / 86400000) * 864000;
    const core = `${bin(2, 6)}${bin(day, 36)}${bin(day, 36)}${bin(506, 12)}${'0'.repeat(48)}1${'0'.repeat(13)}${Array.from({ length: 24 }, (_, i) => Number(purposes.includes(i + 1))).join('')}`;
    return `${pack(`${core.padEnd(213, '0')}${list(vendors)}${bin(0, 17)}${bin(0, 12)}`)}.${pack(`001${list([7, 9])}`)}`;
  };
  const tell = (eventStatus, choice) => {
    const on = (ids) => Object.fromEntries((ids ?? []).map((id) => [id, true]));
    data = { ...data, cmpStatus: 'loaded', eventStatus, tcString: choice ? string(choice) : '', purpose: { consents: on(choice?.purposes) }, vendor: { consents: on(choice?.vendors) } };
    for (const fn of heard) fn(data, true);
  };
  const say = (event, next) => { decision = next; for (const fn of listeners[event]) fn(next); };
  const made = (source, state, more) => ({ categories: { necessary: true, marketing: state === 'granted' }, source, regulation: 'gdpr', model: 'blocking-consent', tcf: true, postureEpoch: 1, decision: state, timestamp: Date.now(), gpcAtDecision: false, expires_at: Math.floor(Date.now() / 1000) + 3600, ...more });

  const answer = (choice, state, more) => {
    const next = made('user', state, more);
    keep('stape_consent', JSON.stringify({ ...next, choice })); // `choice` is ours, to play the string again on the next visit
    keep('euconsent-v2', string(choice));
    say('change', next);
    tell('useractioncomplete', choice);
  };

  setTimeout(() => {
    if (!asked.has('silent')) window.__tcfapi = (command, _, fn) => { if (command === 'addEventListener') { heard.push(fn); fn(data, true); } };
    // like the real one, neither of these tells the tabs that are already open
    cmp.reset = () => {
      for (const name of ['stape_consent', 'euconsent-v2']) document.cookie = `${name}=; Path=/; Max-Age=0${scope}`;
      say('ready', made('implied', 'denied'));
      say('change', made('implied', 'denied'));
    };
    cmp.reject = () => answer({ purposes: [], vendors: [] }, 'denied');
    const old = kept('stape_consent') && JSON.parse(kept('stape_consent'));
    if (old) {
      say('ready', old);
      return tell('tcloaded', old.choice);
    }
    say('ready', made('implied', 'denied'));
    const banner = document.createElement('section');
    banner.className = 'card';
    banner.append('Fake Stape window');
    const button = (label, choice, state, more) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = () => {
        banner.remove();
        answer(choice, state, more);
      };
      banner.append(b);
    };
    button('Reject all', { purposes: [], vendors: [] }, 'denied');
    button('Without vendor 9', { purposes: [1, 2, 7], vendors: [7] }, 'granted', { tcfNarrowed: true });
    button('Allow all', { purposes: [1, 2, 7], vendors: [7, 9] }, 'granted');
    document.body.append(banner);
    tell('cmpuishown');
  }, 150);
}
