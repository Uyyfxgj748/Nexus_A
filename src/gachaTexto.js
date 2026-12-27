// ─────────────────────────────────────────────────────────────────────────────
//  gachaTexto.js — textos cortos para las tarjetas del gacha (#rw)
//
//  Solo afecta lo que se MUESTRA: los datos de personajes.json no se tocan, así
//  que búsquedas (#winfo), reclamos, harem, etc. siguen usando el nombre completo.
//
//    nombreCorto("Nazuna (Shinjiteita Nakamatachi ni Dungeon Okuchi de ...)") → "Nazuna"
//    serieCorta("Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season Part 2")    → "Re:Zero"
// ─────────────────────────────────────────────────────────────────────────────

// Partículas del japonés romanizado que no pueden quedar al final de un título cortado
const PARTICULAS_FINALES = new Set([
    'no', 'wa', 'ni', 'wo', 'o', 'ga', 'de', 'to', 'e', 'ka', 'na', 'mo', 'ya', 'he',
    'desu', 'node', 'nanode', 'the', 'of', 'a', 'an', 'and', 'in', 'on', 'for', 'at',
]);

// Partículas de apellidos que tampoco deben quedar al final de un nombre cortado
const PARTICULAS_NOMBRE = new Set(['de', 'la', 'le', 'los', 'del', 'von', 'van', 'di', 'da', 'du', 'der', 'den']);

// Abreviaturas de las series con títulos larguísimos (se usan solo si el título base no cabe)
const SERIES_CORTAS = [
    [/^dungeon ni deai wo motomeru/i, 'DanMachi'],
    [/^re:zero kara hajimeru/i, 'Re:Zero'],
    [/^kono subarashii sekai ni (?:shukufuku|bakuen)/i, 'KonoSuba'],
    [/^pocket monsters/i, 'Pokémon'],
    [/^youkoso jitsuryoku shijou shugi/i, 'Classroom of the Elite'],
    [/^kimi no koto ga dai ?dai ?dai ?dai ?daisuki/i, '100 Kanojo'],
    [/^arifureta shokugyou de sekai saikyou/i, 'Arifureta'],
    [/^kage no jitsuryokusha/i, 'The Eminence in Shadow'],
    [/^genjitsu shugi yuusha/i, 'Genjitsu Shugi Yuusha'],
    [/^jidou hanbaiki ni umarekawatta/i, 'Jihanki'],
    [/^itai no wa iya nano de bougyoryoku/i, 'Bofuri'],
    [/^otomege sekai wa mob ni kibishii/i, 'Mobseka'],
    [/^tondemo skill de isekai hourou meshi/i, 'Campfire Cooking'],
    [/^100-man no inochi no ue ni/i, '100-man no Inochi'],
    [/^ore wo suki nano wa omae dake/i, 'Oreshura'],
    [/^gaikotsu kishi-sama/i, 'Skeleton Knight'],
    [/^tensei shitara dai nana ouji/i, 'Dai Nana Ouji'],
    [/^saikyou no ousama, nidome/i, 'Saikyou no Ousama'],
    [/^psycho-pass/i, 'Psycho-Pass'],
    [/^yahari ore no seishun love come/i, 'Oregairu'],
    [/^slime taoshite 300-nen/i, 'Slime 300'],
    [/^tensai ouji no akaji/i, 'Tensai Ouji'],
    [/^mondaiji-tachi ga isekai/i, 'Mondaiji-tachi'],
    [/^rokudenashi majutsu koushi/i, 'Akashic Records'],
    [/^isekai de cheat skill wo te ni shita/i, 'Isekai de Cheat Skill'],
    [/^fate\/stay night/i, 'Fate/stay night'],
    [/^fate\/kaleid liner/i, 'Prisma Illya'],
    [/^death march/i, 'Death March'],
    [/^shin no nakama ja nai/i, 'Shin no Nakama'],
    [/^tatoeba last dungeon/i, 'Tatoeba Last Dungeon'],
    [/^choujin koukousei-tachi/i, 'Choujin Koukousei'],
    [/^sokushi cheat/i, 'Sokushi Cheat'],
    [/^uchi no ko no tame naraba/i, 'Uchi no Ko no Tame'],
    [/^kaiko sareta ankoku heishi/i, 'Ankoku Heishi'],
    [/^heppoko jikken animation excel saga/i, 'Excel Saga'],
    [/^shinjiteita nakamatachi ni dungeon okuchi/i, 'Mugen Gacha'],
    [/^otome game no hametsu flag/i, 'Hamefura'],
    [/^ore no imouto ga konna ni kawaii/i, 'Oreimo'],
    [/^watashi ga motenai no wa dou kangaetemo/i, 'WataMote'],
    [/^guild no uketsukejou desu ga/i, 'Guild no Uketsukejou'],
    [/^yuusha party wo tsuihou sareta beast tamer/i, 'Beast Tamer'],
    [/^super danganronpa 2\.5/i, 'Danganronpa 2.5'],
    [/^ore no nounai sentakushi ga/i, 'Ore no Nounai Sentakushi'],
    [/^kanpeki sugite kawai-ge ga nai/i, 'Kawai-ge ga Nai'],
    [/^kimi to boku no saigo no senjou/i, 'Kimisen'],
    [/^kaminaki sekai no kamisama/i, 'Kamikatsu'],
    [/^tensei oujo to tensai reijou/i, 'Tenken'],
    [/^saijaku tamer wa gomi hiroi/i, 'Saijaku Tamer'],
    [/^isekai de mofumofu nadenade/i, 'Mofumofu Nadenade'],
    [/^jishou akuyaku reijou na konyakusha/i, 'Jishou Akuyaku Reijou'],
    [/^zutaboro reijou wa ane no moto/i, 'Zutaboro Reijou'],
    [/^mamahaha no tsurego ga motokano/i, 'Mamahaha no Tsurego'],
    [/^loop 7-kaime no akuyaku reijou/i, 'Loop 7-kaime'],
    [/^a-rank party wo ridatsu shita ore/i, 'A-Rank Party wo Ridatsu'],
    [/^higeki no genkyou to naru saikyou gedou/i, 'Last Boss Joou'],
    [/^ore ga ojou-sama gakkou ni/i, 'Shomin Sample'],
    [/^s-rank monster no "?behemoth"? dakedo/i, 'S-Rank Monster no Behemoth'],
    [/^"?omae gotoki ga maou ni kateru/i, 'Omae Gotoki ga Maou ni'],
    [/^sekai saikou no ansatsusha/i, 'Sekai Saikou no Ansatsusha'],
    [/^tensei kizoku, kantei skill/i, 'Tensei Kizoku'],
    [/^toujima tanzaburou wa kamen rider/i, 'Toujima Tanzaburou'],
    [/^vtuber nanda ga haishin kiri/i, 'VTuber Nanda ga'],
    [/^ore dake level up na ken/i, 'Solo Leveling'],
    [/^dead dead demon/i, "Dead Dead Demon's DDD"],
    [/^sono bisque doll/i, 'Sono Bisque Doll'],
    [/^boku no hero academia/i, 'Boku no Hero Academia'],
    [/^isekai wa smartphone to tomo ni/i, 'Isekai wa Smartphone'],
    [/^chi\. chikyuu no undou/i, 'Chi. Chikyuu no Undou'],
    [/^higurashi no naku koro ni/i, 'Higurashi'],
    [/^tensei shitara slime datta ken/i, 'Tensura'],
    [/^seijo no maryoku wa bannou/i, 'Seijo no Maryoku'],
    [/^hyouken no majutsushi/i, 'Hyouken no Majutsushi'],
    [/^saigo ni hitotsu dake onegai/i, 'Saigo ni Hitotsu dake'],
    [/^kujira no kora wa sajou/i, 'Kujira no Kora'],
    [/^baka to test to shoukanjuu/i, 'Baka to Test'],
    [/^maji de watashi ni koi shinasai/i, 'Maji Koi'],
    [/^shibou yuugi de meshi wo kuu/i, 'Shibou Yuugi'],
    [/^full metal panic/i, 'Full Metal Panic!'],
    [/^love live!? the school idol movie/i, 'Love Live!'],
    [/^rock wa lady no tashinami/i, 'Rock wa Lady'],
    [/^one room, hi atari/i, 'One Room'],
    [/^nageki no bourei wa intai/i, 'Nageki no Bourei'],
    [/^lv1 maou to one room yuusha/i, 'Lv1 Maou'],
    [/^kunoichi tsubaki no mune no uchi/i, 'Kunoichi Tsubaki'],
    [/^boku no kokoro no yabai yatsu/i, 'Bokuyaba'],
    [/^koi wa sekai seifuku no ato de/i, 'Koi wa Sekai Seifuku'],
    [/^kenja no deshi wo nanoru kenja/i, 'Kenja no Deshi'],
];

function cortarEnPalabra(texto, max) {
    if (texto.length <= max) return texto;
    let salida = '';
    for (const palabra of texto.split(' ')) {
        const candidato = salida ? `${salida} ${palabra}` : palabra;
        if (candidato.length > max - 1) break;
        salida = candidato;
    }
    if (!salida) salida = texto.slice(0, max - 1);

    // No dejar "no / wa / ni / the..." colgando al final del título cortado
    let palabras = salida.split(' ');
    while (palabras.length > 1 && PARTICULAS_FINALES.has(palabras[palabras.length - 1].toLowerCase())) palabras.pop();
    return palabras.join(' ').replace(/[\s,:;.\-–~]+$/, '') + '…';
}

// Quita TODO lo que va entre paréntesis (incluye anidados y un "(" sin cerrar):
// "Ranma Saotome (Ranma 1/2 (2024))" → "Ranma Saotome"
function quitarParentesis(texto) {
    let salida = '';
    let profundidad = 0;
    for (const letra of texto) {
        if (letra === '(') profundidad++;
        else if (letra === ')') { if (profundidad > 0) profundidad--; else salida += letra; }
        else if (profundidad === 0) salida += letra;
    }
    return salida.replace(/\s+/g, ' ').trim();
}

// "Nazuna (Shinjiteita Nakamatachi ni ...)" → "Nazuna"
// "Sakura - nagatoro" → "Sakura" · "Lucy / Nyu" → "Lucy" · nombres de 5+ palabras → 3 palabras
function nombreCorto(nombre, max = 28) {
    const original = String(nombre || '').replace(/\s+/g, ' ').trim();
    if (!original) return '—';

    let n = quitarParentesis(original);
    if (n !== original) n = n.replace(/\s+\d+$/, '');          // "Rem (DEATH NOTE) 2" → "Rem"
    n = n.split(/\s[-–]\s|\s\/\s/)[0].trim();                  // "Nombre - serie" / "Nombre / alias"
    if (!n) n = original.replace(/[()]/g, '').trim();

    const palabras = n.split(' ');
    if (palabras.length >= 5) {
        const corto = palabras.slice(0, 3);
        // No dejar "de / la / von / in / the" colgando: "Fontaine La De Blanc…" → "Fontaine…"
        while (corto.length > 1 && (PARTICULAS_FINALES.has(corto[corto.length - 1].toLowerCase()) || PARTICULAS_NOMBRE.has(corto[corto.length - 1].toLowerCase()))) corto.pop();
        n = corto.join(' ') + '…';
    }
    return cortarEnPalabra(n, max);
}

// Género en español (la base trae algunos en inglés)
const GENEROS = {
    'non-binary': 'No binario', 'unknown': 'Desconocido', 'androgynous': 'Andrógino',
    'varies': 'Variable', 'agender': 'Agénero',
};
function generoTexto(genero) {
    const g = String(genero || '').trim();
    if (!g) return '—';
    return GENEROS[g.toLowerCase()] || g;
}

// Título base: sin "(TV)", sin subtítulo (": ..." / " - ..." / " ~ ...") ni temporada/parte
function tituloBase(serie) {
    let s = serie.replace(/\s*\((?:tv|ova|ona|movie|special)\)\s*$/i, '').replace(/\s*\[[^\]]*\]/g, '').trim();
    const corte = s.search(/:\s|\s[-–~]\s/);
    if (corte > 3) s = s.slice(0, corte).trim();
    let previo;
    do {
        previo = s;
        s = s.replace(/\s+(?:\d+(?:st|nd|rd|th)\s+season|season\s*\d+|part\s*\d+|(?:the\s+)?final\s+season|(?:the\s+)?movie|(?:mini\s+)?ovas?|oad|ona|specials?|ii|iii|iv|vi|\d)\s*$/i, '').trim();
    } while (s !== previo && s.length > 3);
    return s;
}

// "Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season Part 2" → "Re:Zero"
// "Kimi to Boku no Saigo no Senjou, Arui wa ..."              → "Kimisen"
function serieCorta(serie, max = 36) {
    const original = String(serie || '').replace(/\s+/g, ' ').trim();
    if (!original) return '—';

    for (const [patron, corto] of SERIES_CORTAS) {
        if (patron.test(original)) return corto;              // abreviaturas conocidas primero
    }

    let s = tituloBase(original);
    if (s.length <= 3) s = original;

    if (s.length > 28) {
        // Muchos títulos largos tienen coma: "Gaikotsu Kishi-sama, Tadaima Isekai e Odekakechuu"
        const coma = s.indexOf(', ');
        if (coma > 6) s = s.slice(0, coma).trim();
    }
    if (s.length > 28) {
        // Títulos de 5+ palabras: se dejan las 3 primeras ("Kujira no Kora wa Sajou ni Utau" → "Kujira no Kora")
        const palabras = s.split(' ');
        if (palabras.length >= 5) {
            const corto = palabras.slice(0, 3);
            while (corto.length > 1 && PARTICULAS_FINALES.has(corto[corto.length - 1].toLowerCase())) corto.pop();
            const unido = corto.join(' ').replace(/[\s,:;.\-–~]+$/, '');
            if (unido.length >= 5) s = unido;
        }
    }
    return cortarEnPalabra(s, max);
}

// Nombre sin paréntesis ni sufijos, SIN recortar (para armar búsquedas, no para mostrar)
function nombreLimpio(nombre) {
    const original = String(nombre || '').replace(/\s+/g, ' ').trim();
    let n = quitarParentesis(original);
    if (n !== original) n = n.replace(/\s+\d+$/, '');
    n = n.split(/\s[-–]\s|\s\/\s/)[0].trim();
    return n || original.replace(/[()]/g, '').trim();
}

// Título de la serie sin temporada/parte/OVA (para armar búsquedas)
function serieBase(serie) {
    const original = String(serie || '').replace(/\s+/g, ' ').trim();
    const s = tituloBase(original);
    return s.length > 3 ? s : original;
}

module.exports = { nombreCorto, serieCorta, cortarEnPalabra, generoTexto, nombreLimpio, serieBase };
