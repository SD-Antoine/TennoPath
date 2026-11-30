// Applique le thème enregistré avant le premier affichage (évite un flash du thème sombre par
// défaut). La valeur de référence reste celle du serveur, rechargée ensuite par l'application.
(function () {
  try {
    var c = JSON.parse(localStorage.getItem('wf-theme') || 'null');
    if (!c || !c.vars) return;
    var r = document.documentElement;
    r.dataset.theme = c.scheme;
    r.style.colorScheme = c.scheme;
    for (var k in c.vars) r.style.setProperty(k, c.vars[k]);
    if (c.bg) r.classList.add('has-bg');
  } catch (e) {}
})();
