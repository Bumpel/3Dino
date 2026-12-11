// Feste Texte und Auswahllisten. Neue Kategorien hier und in wishlist.py (CATEGORIES) ergänzen.

export const WISH_CATEGORIES = [
  ['kits', 'Komplettsets & Kits'], ['heads', 'Köpfe & Helme'], ['body', 'Rücken, Torso & Schulter'],
  ['weapons', 'Waffen & Banner'], ['basing', 'Basing & Gelände'], ['tools', 'Farben, Werkzeug & Zubehör'],
  ['other', 'Sonstiges'], ['links', 'Shops & Ressourcen'],
];
export const CAT_LABEL = Object.fromEntries(WISH_CATEGORIES);

export const STOCK = [['in', 'Lieferbar'], ['late', 'Lieferbar mit Wartezeit'], ['out', 'Ausverkauft'], ['unknown', 'Unbekannt']];
export const STOCK_CLASS = { in: 'good', out: 'bad', late: 'warn', unknown: '' };
export const CURRENCIES = ['EUR', 'GBP', 'USD', 'CHF', 'PLN', 'SEK', 'DKK', 'CZK'];

// Vorschläge für die Eingabefelder beim Hochladen (man kann auch frei tippen)
export const MODEL_CATEGORIES = ['Infanterie', 'Charakter', 'Fahrzeug', 'Monster', 'Elite', 'Bits & Umbauteile', 'Gelände', 'Base', 'Sonstiges'];
export const SCALES = ['28 mm', '32 mm', '54 mm', '75 mm', 'Heroic 28 mm'];
export const FACTIONS = ['Adeptus Custodes', 'Astra Militarum', 'Blood Angels', 'Chaos Space Marines', 'Dark Angels', 'Death Guard',
  'Imperial Fists', 'Iron Hands', 'Necrons', 'Night Lords', 'Orks', 'Space Marines', "T'au Empire", 'Thousand Sons',
  'Tyraniden', 'World Eaters', 'Aeldari', 'Adepta Sororitas', 'Grey Knights', 'Space Wolves'];

export const TRIGGER = { auto: 'automatisch', manual: 'von Hand (alle)', cli: 'Kommandozeile', user: 'eigene Liste', item: 'einzelner Eintrag' };
