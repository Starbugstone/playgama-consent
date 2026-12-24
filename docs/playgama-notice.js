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
      intro: 'To show you an ad now and then, we work with Playgama. It would use this device for:',
      purposes: {
        device: { name: 'Store and read data', detail: UNKNOWN }, // Playgama hasn't said what its SDK stores
        ads: { name: 'Choose and deliver an ad', detail: 'It uses your IP address, the country and city it points to, your browser and the page you are on.' },
        measure: { name: 'Count ads', detail: 'It records that an ad was shown or pressed.' },
      },
      needed: 'An ad needs all three. If you leave one out, you see no ads.',
      refusing: 'If you refuse, you see no ads and the game stays the same.',
      withdrawing: 'You can change your mind at any time in the game’s settings.',
      // Which of those further purposes hold, on what legal ground, and how to object to the last. What the SDK stores and for how long (90 days is documented for another product, `_pgid` in Prebid), how long Playgama keeps
      // the rest, and the safeguards for the United Arab Emirates and the United States. Then: "Next, a window by Stape asks about
      // the companies on the IAB list. Stape logs that answer for three years, with your country and this page's domain."
      data: UNKNOWN,
      rights: 'You can ask to see, correct or delete your data, and complain to your data protection authority. How to reach us:',
      recipients: 'Who gets data',
      refuse: 'Refuse all', accept: 'Accept all', choose: 'Choose by purpose', save: 'Save my choice',
    },
    fr: {
      title: 'Publicités entre les niveaux : Playgama',
      intro: 'Pour vous montrer une publicité de temps en temps, nous travaillons avec Playgama. Cette société utiliserait cet appareil pour :',
      purposes: {
        device: { name: 'Enregistrer et lire des données', detail: UNKNOWN }, // as in English
        ads: { name: 'Choisir et afficher une publicité', detail: 'Elle utilise votre adresse IP, le pays et la ville qu’elle indique, votre navigateur et la page où vous êtes.' },
        measure: { name: 'Compter les publicités', detail: 'Elle note qu’une publicité a été affichée ou touchée.' },
      },
      needed: 'Une publicité a besoin des trois. S’il en manque une, vous n’en verrez aucune.',
      refusing: 'Si vous refusez, vous ne voyez aucune publicité et le jeu reste le même.',
      withdrawing: 'Vous pouvez changer d’avis à tout moment dans les réglages du jeu.',
      data: UNKNOWN, // as in English
      rights: 'Vous pouvez demander à voir, corriger ou effacer vos données, et saisir votre autorité de protection des données. Nous joindre :',
      recipients: 'Qui reçoit des données',
      refuse: 'Tout refuser', accept: 'Tout accepter', choose: 'Choisir par finalité', save: 'Enregistrer mon choix',
    },
  },
};
