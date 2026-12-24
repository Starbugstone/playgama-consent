// An invented notice, to show its shape. Every name, address and fact in it is made up: write your own.
export const notice = (version) => ({
  version,
  publisher: { name: 'Example Games', policy: 'https://games.example/privacy' },
  recipients: [
    { name: 'Example Ads', policy: 'https://ads.example/privacy', purposes: ['device', 'measure'] },
    { name: 'Example Counter', policy: 'https://counter.example/privacy', purposes: ['measure'] },
  ],
  purposes: ['device', 'measure'],
  texts: {
    en: {
      title: 'Ads between levels: your choice',
      intro: 'Example Games would like to show an ad now and then. The companies below would then use this device for:',
      purposes: {
        device: { name: 'Store and read data', detail: 'A made-up identifier is kept on this device.' },
        measure: { name: 'Count ads', detail: 'They record that an ad was shown.' },
      },
      needed: 'An ad needs both. If you allow only one, you see no ads.',
      refusing: 'If you refuse, you see no ads and the game stays the same.',
      withdrawing: 'You can change your mind at any time in Options, under Ads.',
      data: 'The identifier lasts 30 days and stays in Exampleland.',
      rights: 'You can ask to see or delete your data, and complain to your data protection authority. How to reach us:',
      recipients: 'Who gets data',
      refuse: 'Refuse all', accept: 'Accept all', choose: 'Choose by purpose', save: 'Save my choice',
    },
    fr: {
      title: 'Publicités entre les niveaux : à vous de choisir',
      intro: 'Example Games aimerait afficher une publicité de temps en temps. Les sociétés ci-dessous utiliseraient alors cet appareil pour :',
      purposes: {
        device: { name: 'Enregistrer et lire des données', detail: 'Un identifiant inventé est gardé sur cet appareil.' },
        measure: { name: 'Compter les publicités', detail: 'Elles notent qu’une publicité a été affichée.' },
      },
      needed: 'Une publicité a besoin des deux. Si vous n’en acceptez qu’une, vous n’en verrez aucune.',
      refusing: 'Si vous refusez, vous ne voyez aucune publicité et le jeu reste le même.',
      withdrawing: 'Vous pouvez changer d’avis à tout moment dans Options, à la ligne Publicités.',
      data: 'L’identifiant dure 30 jours et reste en Exampleland.',
      rights: 'Vous pouvez demander à voir ou à effacer vos données, et saisir votre autorité de protection des données. Nous joindre :',
      recipients: 'Qui reçoit des données',
      refuse: 'Tout refuser', accept: 'Tout accepter', choose: 'Choisir par finalité', save: 'Enregistrer mon choix',
    },
  },
});
