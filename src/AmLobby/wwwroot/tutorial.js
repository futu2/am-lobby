'use strict';

(() => {
  function bindTutorial(tutorial, onClose) {
    const desktop = Boolean(window.lobbyClientSteam);
    for (const element of tutorial.querySelectorAll('[data-browser-guide]')) element.hidden = desktop;
    for (const element of tutorial.querySelectorAll('[data-desktop-guide]')) element.hidden = !desktop;
    const steps = [...tutorial.querySelectorAll('[data-step]')];
    const panels = steps.map(step => tutorial.querySelector('#' + step.getAttribute('aria-controls')));
    const previous = tutorial.querySelector('#tutorial-previous');
    const next = tutorial.querySelector('#tutorial-next');
    const nextLabel = next.querySelector('span');
    const nextIcon = next.querySelector('svg');
    let activeStep = 0;

    function showStep(index) {
      activeStep = index;
      const atEnd = index === steps.length - 1;
      for (const [position, step] of steps.entries()) {
        if (position === index) step.setAttribute('aria-current', 'step');
        else step.removeAttribute('aria-current');
        panels[position].hidden = position !== index;
      }
      previous.hidden = index === 0;
      nextLabel.textContent = t(atEnd ? '完成' : '下一步');
      nextIcon.toggleAttribute('hidden', atEnd);
      panels[index].querySelector('h3').focus({ preventScroll: true });
      tutorial.scrollTop = 0;
    }

    for (const [index, step] of steps.entries()) step.addEventListener('click', () => showStep(index));
    previous.addEventListener('click', () => showStep(activeStep - 1));
    next.addEventListener('click', () => {
      if (activeStep === steps.length - 1) tutorial.close();
      else showStep(activeStep + 1);
    });
    tutorial.addEventListener('close', onClose);
    return () => {
      tutorial.showModal();
      showStep(0);
    };
  }

  const standalone = document.getElementById('tutorial');
  if (standalone) {
    const returnLink = document.getElementById('tutorial-return');
    bindTutorial(standalone, () => location.replace(returnLink.href))();
    return;
  }

  const entry = document.getElementById('open-tutorial');
  if (!entry) return;
  let open;
  let loading = false;
  entry.addEventListener('click', async event => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (loading) return;
    loading = true;
    try {
      if (!open) {
        const response = await fetch(entry.href);
        if (!response.ok) throw new Error('Tutorial unavailable');
        const page = new DOMParser().parseFromString(await response.text(), 'text/html');
        const icons = page.getElementById('tutorial-icons');
        const tutorial = page.getElementById('tutorial');
        if (!icons || !tutorial) throw new Error('Tutorial content missing');
        const modal = document.importNode(tutorial, true);
        localizeElements(modal);
        document.body.append(document.importNode(icons, true), modal);
        entry.setAttribute('aria-controls', modal.id);
        open = bindTutorial(modal, () => {
          entry.setAttribute('aria-expanded', 'false');
          entry.focus();
        });
      }
      open();
      entry.setAttribute('aria-expanded', 'true');
    } catch {
      location.assign(entry.href);
    } finally {
      loading = false;
    }
  });
})();
