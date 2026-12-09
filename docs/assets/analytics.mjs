import {loadPrelaunchConfig, activatePrelaunch} from '../prelaunch-config.mjs';
try { activatePrelaunch(await loadPrelaunchConfig(new URL('../prelaunch-config.v1.json', import.meta.url))); } catch { document.documentElement.dataset.prelaunch = 'fallback'; }

// Carry ?ref=CODE across navigation during this browser tab session and show it on /download/.
try {
  const params = new URLSearchParams(location.search);
  const rawRef = (params.get('ref') || '').trim().toUpperCase();
  if (/^[A-Z0-9]{4,16}$/.test(rawRef)) sessionStorage.setItem('tc_creator_ref', rawRef);
  const savedRef = (sessionStorage.getItem('tc_creator_ref') || '').trim().toUpperCase();
  if (/^[A-Z0-9]{4,16}$/.test(savedRef) && location.pathname.includes('/download')) {
    const paintRef = () => {
      const facts = document.getElementById('download-facts');
      if (!facts || document.getElementById('download-creator-ref')) return;
      const p = document.createElement('p');
      p.id = 'download-creator-ref';
      p.className = 'facts';
      const strong = document.createElement('strong');
      strong.textContent = savedRef;
      const link = document.createElement('a');
      link.href = `https://consumer-authority-926035502703.us-central1.run.app/account?ref=${encodeURIComponent(savedRef)}`;
      link.textContent = 'Sign in with this code';
      p.append('Referred by creator code ', strong, ' — ', link, ' or enter it in Settings, Plan & billing.');
      facts.insertAdjacentElement('afterend', p);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', paintRef, { once: true });
    else paintRef();
  }
} catch {}
