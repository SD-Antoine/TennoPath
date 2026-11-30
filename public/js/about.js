// Informations de publication, utilisées par les pages juridiques, la section « À propos » et le
// bouton « Me soutenir ». Le nom de l'éditeur figure aussi dans LICENSE, electron/assets/license_*.txt
// et package.json (author, copyright).
export const ABOUT = {
  appName: 'TennoPath',
  publisher: 'Solla', // nom ou pseudonyme de l'éditeur (particulier, à titre non professionnel)
  // Adresse de contact : e-mail ou page de contact (ex. page « Issues » du dépôt). Vide = pas de contact
  // public : les phrases des pages juridiques entre {{#CONTACT}} et {{/CONTACT}} sont alors retirées.
  contact: '',
  repo: 'https://github.com/SD-Antoine/TennoPath', // dépôt du code source
  // Hébergeur des téléchargements (GitHub Releases), par langue.
  host: {
    fr: 'GitHub, Inc., 88 Colin P. Kelly Jr. Street, San Francisco, CA 94107, États-Unis',
    en: 'GitHub, Inc., 88 Colin P. Kelly Jr. Street, San Francisco, CA 94107, United States',
  },
  donateUrl: 'https://buymeacoffee.com/xsolla', // lien du bouton « Me soutenir »
  legalUpdated: '2026-11-30', // date de dernière mise à jour des pages juridiques (AAAA-MM-JJ)
};

const CUP = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h12.5v4.5A5.5 5.5 0 0 1 11 19H9.5A5.5 5.5 0 0 1 4 13.5z"/><path d="M16.5 10.5h1.3a2.6 2.6 0 0 1 0 5.2h-1.6"/><path d="M8 3.6c-.7 1 .7 2 0 3M12 3.6c-.7 1 .7 2 0 3"/></svg>';

// Bouton « Me soutenir » : lien vers la page de dons (navigateur), ou message tant qu'il n'est pas défini.
export function donateButton(extraClass = '') {
  const url = ABOUT.donateUrl.trim();
  const cls = `btn donate ${extraClass}`.trim();
  if (/^https:\/\//i.test(url)) return `<a class="${cls}" href="${url.replace(/"/g, '%22')}" target="_blank" rel="noopener">${CUP}<span>Me soutenir</span></a>`;
  return `<button type="button" class="${cls}" data-donate-missing title="Lien à venir">${CUP}<span>Me soutenir</span></button>`;
}

export const LEGAL_PAGES = [
  ['confidentialite', 'Politique de confidentialité'],
  ['conditions', "Conditions d'utilisation"],
  ['mentions', 'Mentions légales'],
  ['licences', 'Licences et crédits'],
];
