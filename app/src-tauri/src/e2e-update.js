// Nur für den Test des Updaters (tests/e2e/update.mjs): wird ausschließlich im Debug-Build und mit
// PROJECTDECK_E2E=update geladen. Bestätigt die Frage nach dem Update einmal, wie ein Klick auf den Knopf.
(function () {
  const timer = setInterval(() => {
    const dialog = document.getElementById('confirmDialog');
    if (!dialog || !dialog.open) return;
    clearInterval(timer);
    document.getElementById('confirmOk').click();
  }, 200);
})();
