const colors = {
  light: {
    text: '#1F1C18',
    tint: '#B54E30',
    background: '#FFFDF8',        // Warm wool felt
    foreground: '#1F1C18',         // Roasted espresso ink
    card: '#FFFFFF',
    cardFelt: '#F8F5EE',           // Subtle felt texture surface
    cardForeground: '#1F1C18',
    primary: '#B54E30',            // Terracotta Clay — Season 1 (WCAG AA)
    primaryForeground: '#FFFDF8',
    secondary: '#F1EBDD',
    secondaryForeground: '#1F1C18',
    muted: '#F4EFE6',
    mutedForeground: '#655C4D',    // Warm Taupe (WCAG AA on felt & skyWash)
    accent: '#B54E30',
    accentForeground: '#FFFDF8',
    honey: '#E8C46B',              // Honey Gold — btn-felt primary CTA
    honeyDeep: '#8A6412',          // Honey Deep — pills, levels, dashed borders (WCAG AA)
    sage: '#9DBE93',               // Sage — comprehension, sequential stages
    sageDeep: '#44723D',           // Sage Deep — P2 · COLLAB pillar (WCAG AA)
    slate: '#8FB0D4',              // Dusk Slate — XP, Season 2
    slateDeep: '#3F658B',          // Slate Deep — P1 · GRAPH pillar, marathon (WCAG AA)
    terracotta: '#B54E30',         // Terracotta — primary Season 1 action (WCAG AA)
    terracottaSoft: '#EF9E82',     // Terracotta Soft — loop + critic accent
    peach: '#F6ECD2',              // Peach wash — P3 · DYNAMIC bg
    skyWash: '#DFE9F3',            // Sky wash — P1 · GRAPH bg
    mintWash: '#E6EFE2',           // Mint wash — P2 · COLLAB bg
    destructive: '#DC2626',
    destructiveForeground: '#FFFFFF',
    border: '#EADEC7',
    borderDashed: '#B98F2F66',     // Honey-tinted dashed pill border
    borderFelt: '#CF6D4D55',       // Felt-card inset tint (terracotta)
    borderFeltSlate: '#52789F55',  // Felt-card inset tint (slate)
    borderFeltSage: '#9DBE9355',   // Felt-card inset tint (sage)
    borderFeltHoney: '#E8C46B55',  // Felt-card inset tint (honey)
    input: '#EADEC7',
    textSecondary: '#655C4D',
    shadow: 'rgba(90, 70, 40, 0.12)',       // Warm tactile shadow
    shadowDeep: 'rgba(90, 70, 40, 0.5)',    // Deep felt card shadow
  },
  dark: {
    text: '#FFFDF8',
    tint: '#E87E61',
    background: '#1A1714',         // Deep Roasted Charcoal Espresso
    foreground: '#FFFDF8',
    card: '#24201B',
    cardFelt: '#2A2520',
    cardForeground: '#FFFDF8',
    primary: '#E87E61',
    primaryForeground: '#FFFDF8',
    secondary: '#322C25',
    secondaryForeground: '#FFFDF8',
    muted: '#2D2721',
    mutedForeground: '#A89D88',
    accent: '#E87E61',
    accentForeground: '#FFFDF8',
    honey: '#E8C46B',
    honeyDeep: '#E6B953',
    sage: '#9DBE93',
    sageDeep: '#82B87A',
    slate: '#8FB0D4',
    slateDeep: '#7EA6CE',
    terracotta: '#E87E61',
    terracottaSoft: '#EF9E82',
    peach: '#3D3020',
    skyWash: '#2A3340',
    mintWash: '#253028',
    destructive: '#F87171',
    destructiveForeground: '#FFFFFF',
    border: '#3D362D',
    borderDashed: '#B98F2F66',
    borderFelt: '#CF6D4D55',
    borderFeltSlate: '#52789F55',
    borderFeltSage: '#9DBE9355',
    borderFeltHoney: '#E8C46B55',
    input: '#3D362D',
    textSecondary: '#A89D88',
    shadow: 'rgba(0, 0, 0, 0.45)',
    shadowDeep: 'rgba(0, 0, 0, 0.6)',
  },
  radius: 22,              // Felt-card standard radius (22-26px)
  radiusLarge: 26,          // Hero felt-card radius
  radiusPill: 20,           // Rounded pill radius
  radiusSmall: 14,          // Small elements radius
};

export default colors;
