// DRAFT of one notice about Playgama for several games of one publisher. Not approved, and not legal advice.
// What we could not find in public documents is left empty, with the reason beside it. `ChoicePlatform` refuses to start
// while a line is empty: fill it from a source, never from a guess. The sources are in docs/stape.md, "What is known".
const UNKNOWN = '';

export const notice = {
  version: 'draft-1',
  publisher: {
    name: UNKNOWN, // who publishes the games: the same name as in the legal notice
    policy: UNKNOWN, // the privacy page that covers all the games
  },
  recipients: [
    {
      name: 'LeadToChanges L.L.C-FZ (Playgama), Dubai',
      // https://playgama.com/confidential covers Playgama's own site and games, and doesn't mention ads on other sites.
      // Playgama has to say which page tells players about those.
      policy: UNKNOWN,
      purposes: ['device', 'ads', 'measure'],
    },
    // Every other company that gets data. For Starter, Playgama names none, but its data agreement allows "demand partners, bidders".
  ],
  // Playgama's data agreement also names profiles and personalised ads, passing data to bidders, and improving its services and
  // models. Before `data` below is filled in, Playgama has to say which of them hold on Starter. Profiles would be a purpose of their own here.
  purposes: ['device', 'ads', 'measure'],
  texts: {
    en: {
      title: 'Ads between levels: Playgama',
      intro: 'To show you an ad now and then, we work with Playgama. If you accept, Playgama will use your device to:',
      purposes: {
        device: { name: 'Store and read data', detail: UNKNOWN }, // Playgama hasn't said what its SDK stores
        ads: { name: 'Choose and deliver an ad', detail: 'Playgama uses your IP address, the country and city it points to, your browser, your type of device and the page you are on.' },
        measure: { name: 'Count ads', detail: 'Playgama records that an ad was shown or clicked.' },
      },
      needed: 'An ad needs your permission for all three. If you refuse one, you will see no ads.',
      refusing: 'If you refuse, you will see no ads, and the game stays the same.',
      withdrawing: 'You can change your mind at any time in the game’s settings.',
      // Which of those further purposes hold, on what legal ground, and how to object to the last. What the SDK stores and for how long (90 days is documented for another product, `_pgid` in Prebid), how long Playgama keeps
      // the rest, and the safeguards for the United Arab Emirates and the United States. Then: "Next, a window by Stape asks about
      // the companies on the IAB list. Stape logs that answer for three years, with your country and this page's domain.
      // If you change your mind in the game, we don't tell Stape, and the number needed to find that entry again is deleted."
      data: UNKNOWN,
      rights: 'You can ask to see, correct or delete your data, and complain to your data protection authority. Privacy policy and contact:',
      recipients: 'Who gets data',
      refuse: 'Refuse all', accept: 'Accept all', choose: 'Choose by purpose', save: 'Save my choice',
    },
    fr: {
      title: 'Publicités entre les niveaux : Playgama',
      intro: 'Pour vous afficher une publicité de temps en temps, nous faisons appel à Playgama. Si vous acceptez, Playgama utilisera votre appareil pour :',
      purposes: {
        device: { name: 'Enregistrer et lire des données', detail: UNKNOWN }, // as in English
        ads: { name: 'Choisir et afficher une publicité', detail: 'Playgama utilise votre adresse IP, le pays et la ville correspondants, votre navigateur, votre type d’appareil et la page où vous êtes.' },
        measure: { name: 'Compter les publicités', detail: 'Playgama enregistre qu’une publicité a été affichée ou cliquée.' },
      },
      needed: 'Pour afficher une publicité, ces trois autorisations sont nécessaires. Si vous en refusez une, vous ne verrez aucune publicité.',
      refusing: 'Si vous refusez, vous ne verrez aucune publicité et le jeu restera le même.',
      withdrawing: 'Vous pouvez changer d’avis à tout moment dans les réglages du jeu.',
      data: UNKNOWN, // as in English
      rights: 'Vous pouvez demander à voir, corriger ou effacer vos données, et saisir votre autorité de protection des données. Politique de confidentialité et contact :',
      recipients: 'Qui reçoit des données',
      refuse: 'Tout refuser', accept: 'Tout accepter', choose: 'Personnaliser', save: 'Enregistrer mon choix',
    },
  },
};
