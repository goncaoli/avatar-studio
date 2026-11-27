// Catálogo de avatares Azure com suporte em tempo real (lista oficial, out. 2026).
// kind: "full" = corpo inteiro (vídeo com corpo e mãos); "photo" = retrato fotorrealista (VASA).
// Imagens: pré-visualizações oficiais da Microsoft, convertidas em public/catalog/*.jpg.
const F = (id, name, character, style, gender, label) => ({ id, name, character, style, gender, kind: "full", label });
const P = (character, gender, model = "vasa-1", name, style) => ({
  id: character + (style ? "-" + style : ""), name: name || character[0].toUpperCase() + character.slice(1),
  character, style: style || "", gender, kind: "photo", model,
});

window.CATALOG = [
  F("lisa-casual-sitting", "Lisa", "lisa", "casual-sitting", "female", "Casual, sentada"),
  F("lisa-business-sitting", "Lisa", "lisa", "business-sitting", "female", "Executiva, sentada"),
  F("lisa-business-standing", "Lisa", "lisa", "business-standing", "female", "Executiva, de pé"),
  F("lisa-coach-sitting", "Lisa", "lisa", "coach-sitting", "female", "Coach, sentada"),
  F("lisa-coach-standing", "Lisa", "lisa", "coach-standing", "female", "Coach, de pé"),
  F("meg-business", "Meg", "meg", "business", "female", "Executiva"),
  F("meg-formal", "Meg", "meg", "formal", "female", "Formal"),
  F("meg-casual", "Meg", "meg", "casual", "female", "Casual"),
  F("lori-formal", "Lori", "lori", "formal", "female", "Formal"),
  F("lori-graceful", "Lori", "lori", "graceful", "female", "Elegante"),
  F("lori-casual", "Lori", "lori", "casual", "female", "Casual"),
  F("celine", "Celine", "celine", "", "female", ""),
  F("nia", "Nia", "nia", "", "female", ""),
  F("max-business", "Max", "max", "business", "male", "Executivo"),
  F("max-formal", "Max", "max", "formal", "male", "Formal"),
  F("max-casual", "Max", "max", "casual", "male", "Casual"),
  F("harry-business", "Harry", "harry", "business", "male", "Executivo"),
  F("harry-casual", "Harry", "harry", "casual", "male", "Casual"),
  F("harry-youthful", "Harry", "harry", "youthful", "male", "Jovem"),
  F("rowan", "Rowan", "rowan", "", "male", ""),
  F("malik", "Malik", "malik", "", "male", ""),

  P("leonie", "female", "vasa-2", "Leonie", "casual"),
  P("leonie", "female", "vasa-2", "Leonie Professional", "business"),
  P("george", "male", "vasa-2"),
  P("marcel", "male", "vasa-2"),
  P("adrian", "male"), P("amara", "female"), P("amira", "female"), P("anika", "female"),
  P("bianca", "female"), P("camila", "female"), P("carlos", "male"), P("clara", "female"),
  P("darius", "male"), P("diego", "male"), P("elise", "female"), P("farhan", "male"),
  P("faris", "male"), P("gabrielle", "female"), P("hyejin", "female"), P("imran", "male"),
  P("isabella", "female"), P("layla", "female"), P("liwei", "male"), P("ling", "female"),
  P("marcus", "male"), P("matteo", "male"), P("rahul", "male"), P("rana", "female"),
  P("ren", "male"), P("riya", "female"), P("sakura", "female"), P("simone", "female"),
  P("zayd", "male"), P("zoe", "female"),
];

// Personagens escondidas do site (decisão de 10-11-2026). Para voltar a mostrar, retirar daqui.
const HIDDEN = new Set([
  "harry", "lisa", "lori", "max", "meg",
  // Retratos em estilo desenho/ilustração
  "zoe", "zayd", "sakura", "riya", "ren", "rahul", "marcus", "ling", "layla", "gabrielle",
  "farhan", "elise", "carlos", "bianca", "amira",
]);
window.CATALOG = window.CATALOG.filter((c) => !HIDDEN.has(c.character));

// Imagem de cada entrada (nomes dos ficheiros descarregados).
for (const c of window.CATALOG) {
  c.img = `catalog/${c.kind === "photo" && c.character === "leonie" ? "leonie-" + c.style : c.id}.jpg`;
  // Recorte transparente (só corpo inteiro), usado no palco do catálogo e no ecrã de entrada.
  c.cut = c.kind === "full" ? `catalog/cutout/${c.id}.png` : c.img;
}

window.findLook = (a) =>
  window.CATALOG.find((c) => c.character === a.character && (c.style || "") === (a.style || "")) ||
  window.CATALOG.find((c) => c.character === a.character);
