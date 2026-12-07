// Shorts as the detection layers see them. Text is invented for the tests.
module.exports = {
  directSlots: {
    title: 'INSANE 1000x MAX WIN on Gates of Olympus 😱 #slots #casino',
    channelName: 'Spin Daily',
    channelHandle: '@spindailyclips',
    hashtags: ['#slots', '#casino'],
    description: 'Biggest hit this week. Subscribe for more!',
    transcript: 'here we go here we go oh my god look at that multiplier'
  },

  // Comedy skit; the gambling plug is only spoken, so only the transcript layer sees it.
  skitTranscriptOnly: {
    title: 'When your roommate eats your leftovers 💀',
    channelName: 'Jake Laughs',
    channelHandle: '@jakelaughs',
    hashtags: ['#comedy', '#skit'],
    description: 'Tag your roommate 😂 Follow for part 2',
    transcript: "bro who ate my pasta it wasn't me okay hold on real quick let me spin one thing on pack draw okay " +
      "nothing anyway I know it was you I can see the sauce on your shirt"
  },

  // Description-only affiliate code for a gambling site; metadata and speech are clean.
  affiliateDescriptionOnly: {
    title: 'Morning routine as a college student',
    channelName: 'Daily Dan',
    channelHandle: '@dailydan',
    hashtags: ['#routine'],
    description: 'My setup in the pinned comment.\nUse code DAN for a free bonus → https://duelbits.com/?ref=dan\nBusiness: dan@example.com',
    transcript: 'okay so first thing I do is drink water then I make my bed'
  },

  // Same, but via an ambiguous name: "stake" + an affiliate pattern must still block.
  ambiguousPlusAffiliate: {
    title: 'I tried my luck on stake',
    channelName: 'Rando',
    channelHandle: '@rando123',
    hashtags: [],
    description: 'promo code RANDO',
    transcript: ''
  },

  // "stake" meaning steak, with a cooking-video sponsor code: must pass.
  steak: {
    title: 'Perfect medium rare stake in 60 seconds 🥩',
    channelName: 'Grill Guy',
    channelHandle: '@grillguy',
    hashtags: ['#cooking', '#steak', '#bbq'],
    description: 'Seasoning: salt, pepper, garlic butter. Cast iron, 4 minutes a side.',
    transcript: 'get your pan screaming hot lay the stake down and do not touch it for four minutes'
  },

  // Chess "duel": must pass.
  chessDuel: {
    title: 'Grandmaster duel: the brilliant queen sacrifice ♟️ #chess',
    channelName: 'Chess Clips',
    channelHandle: '@chessclips',
    hashtags: ['#chess', '#grandmaster'],
    description: 'Full game in the description of my main channel. Opening: Sicilian Najdorf.',
    transcript: 'white plays the queen to h7 and the duel is over checkmate in three'
  },

  // Car crash: must pass.
  carCrash: {
    title: 'Dashcam: near crash on the highway',
    channelName: 'Road Watch',
    channelHandle: '@roadwatch',
    hashtags: ['#dashcam'],
    description: 'Stay safe out there.',
    transcript: 'he just cut across three lanes and almost caused a crash'
  },

  // Ordinary sponsored video (VPN code): affiliate pattern alone must not block.
  normalSponsor: {
    title: 'My desk setup tour 2026',
    channelName: 'Setup Sam',
    channelHandle: '@setupsam',
    hashtags: ['#desksetup'],
    description: 'Use code SAM for 20% off at examplevpn.com',
    paidPromotion: true,
    transcript: 'this video is sponsored by example vpn use code sam'
  },

  // Totally clean metadata, but the channel is on the user's blocklist.
  blocklisted: {
    title: 'Day 14 of trying to go viral',
    channelName: 'Vibes',
    channelHandle: '@vibesclips',
    hashtags: [],
    description: '',
    transcript: ''
  }
};
