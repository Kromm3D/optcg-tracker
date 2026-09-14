# Mulligan Trainer — plan

> Rama: `feature/mulligan-trainer`
> Fuente del framework: notas del Vault
> `02 - AREAS/Card Games/One Piece Card Game/Methodology/Mulligan.md` (Flesh's
> Fundamentals Masterclass) y `Breakdowns/When to mulligan.md`.

## 1. Qué es

Una pantalla de entrenamiento: coges uno de tus mazos, eliges si vas primero o
segundo (o aleatorio) y contra qué líder juegas, y la app te reparte manos de 5
cartas reales de ese decklist. Tú decides **quedar o mulligan**; sólo *después*
la app revela su puntuación 0–10 con el desglose y te dice si coincidís.

El objetivo no es "que la app juegue por ti", es lo que dice la nota del Vault:
robar manos y evaluarlas sin jugar partidas, para (a) interiorizar qué es una
buena mano en ese mazo y (b) detectar problemas de construcción del mazo.

## 2. El framework (de las notas)

Cuatro factores, todos presentes en ambas notas:

| Factor | Qué mide | De dónde sale |
|---|---|---|
| **Curva** | ¿Puedo gastar todo el DON!! en los primeros turnos? | Yendo primero: 1,3,5,7,9,10. Yendo segundo: 2,4,6,8,10. |
| **Key cards** | ¿Tengo las 2–4 cartas que ganan *este* matchup? | Marcadas por el usuario, por mazo (y opcionalmente por matchup). |
| **Counter** | ¿Puedo defender la vida temprana? | `card.counter` (1000/2000/null) sumado en mano. |
| **Mulligan sets** | Cartas que sólo valen si tienes su pareja (ramp + bicho gordo). | Pares definidos por el usuario. ✅ v2 (2026-09-14): huérfana = fuera de la curva y −0.5 (tope −1.0). |

Y dos moduladores clave:

- **La curva cambia lo que quieres.** La nota es explícita: *"no quieres las
  mismas cartas según quién esté on the play"*. Yendo primero un 3-coste vale
  mucho; yendo segundo el mazo llega antes a su curva media (4/6).
- **El matchup mueve el listón, no la nota.** Matchup bueno → una mano media
  (1 key card + curva jugable) basta, no seas codicioso. Matchup malo → un 6/10
  no vale, mulligan buscando un 8–10, porque una mano media pierde igual.

## 3. Algoritmo de puntuación

`scoreHand(hand, { deck, goingFirst, keyCards, matchup }) → { score, breakdown[], verdict }`

Puntuación 0–10 por suma ponderada:

### 3.1 Curva (0–4 pts) — el peso más alto

Se toman los **3 primeros turnos de la curva real** según el orden de juego:

- Primero → DON!! 1, 3, 5
- Segundo → DON!! 2, 4, 6

Para cada turno se comprueba si queda en mano una carta jugable con ese DON!!
(asignación greedy: la carta más cara que entre, sin reusar cartas). Los turnos
tempranos pesan más:

```
turno 1 → 1.5 pts   turno 2 → 1.5 pts   turno 3 → 1.0 pts
```

Los Events y Stages cuentan como jugables por coste igual que los Characters.

### 3.2 Key cards (0–3 pts)

```
0 key cards → 0     1 key card → 2.0     2+ key cards → 3.0
```

Si el usuario no ha marcado key cards en ese mazo, este bloque se reparte
proporcionalmente entre curva y counter y se avisa en la UI ("marca tus key
cards para una puntuación real").

### 3.3 Counter (0–2 pts)

Suma de `counter` de la mano:

```
0        → 0
1000–2000 → 1.0
3000+     → 2.0
```

### 3.4 Penalizaciones (hasta −1.5)

- **Flood** (mano cara): 3+ cartas de coste ≥ 6 → −1.0
- **Flood inverso** (mano toda de 1–2 costes, sin nada por encima de 3) → −0.5
- Ambas pueden acumularse; el total se recorta a `[0, 10]`.

### 3.5 Veredicto

El umbral depende del matchup, tal cual la nota:

| Matchup | Umbral de "quedarse" |
|---|---|
| Favorable | ≥ 5.0 |
| Igualado | ≥ 6.5 |
| Desfavorable | ≥ 8.0 |

Entre umbral−1 y umbral se marca como **judgment call** (el "7/10 depende") en
vez de dar un veredicto tajante, y se muestra el razonamiento.

### 3.6 Explicabilidad (no negociable)

El resultado nunca es sólo un número. Devuelve líneas de desglose i18n-adas:
*"Curva: cubres turno 1 y 3, te falta el 5"*, *"Sin counter: riesgo de perder
mucha vida temprana"*, *"1 de tus 3 key cards"*. Sin esto la herramienta no
enseña nada, sólo puntúa.

## 4. Matchups y líderes

- El oponente se elige buscando un **líder** en el índice de cartas
  (`type === 'Leader'`).
- El matchup (favorable/igualado/desfavorable) lo **marca el usuario** y se
  guarda por par (mazo, líder rival). No lo inventamos: no tenemos datos de
  winrate, y la nota deja claro que el matchup lo conoces por reps.
- **v2 — ✅ hecho 2026-09-14:** key cards específicas por matchup —
  la nota insiste en que contra control mulliganeas por tus herramientas de
  late game aunque pierdas "buena curva".

## 5. Modo simulación (deck-building feedback)

Botón "Simular 200 manos": corre el scorer sin UI y devuelve:

- Distribución de puntuaciones (histograma).
- % de manos que superan el umbral en cada tipo de matchup.
- % de manos que abren con ≥1 key card (contrastable con la mates de la nota:
  4 copias en 50 cartas ≈ 35% a una mano, ≈ 58% con mulligan).
- Turnos de la curva que más falla el mazo.

Esto es lo que convierte el juguete en herramienta de construcción.

## 6. Archivos

**Nuevos**

- `app/src/lib/mulligan.ts` — `drawHand()`, `scoreHand()`, `simulate()`. Lógica
  pura, sin React ni AsyncStorage. Es lo que se puede razonar y testear.
- `app/src/lib/mulliganConfig.ts` — persistencia de key cards y matchups por
  mazo. Clave nueva `optcg.mulligan.v1`, patrón cache + listeners igual que
  `decks.ts` / `collection.ts`. **Separado de `Deck`** a propósito: no tocamos
  la forma que sincroniza con Supabase.
- `app/src/screens/MulliganScreen.tsx` — setup + reparto + veredicto + stats de
  sesión.
- `app/src/components/MulliganSetupSheet.tsx` — orden de turno, líder rival,
  matchup, key cards.

**Tocados**

- `app/src/navigation.ts` — `Mulligan: { deckId: string }` + `MulliganScreenProps`.
- `App.tsx` — registrar la pantalla en el stack raíz.
- `app/src/screens/DeckDetailScreen.tsx` — entrada "Practicar mulligan".
- `app/src/i18n/en.ts` + `es.ts` — bloque `mulligan.*` en **ambos**.

## 7. Orden de trabajo

1. ✅ `lib/mulligan.ts` (draw + score + simulate) — el núcleo, sin UI.
2. ✅ `lib/mulliganConfig.ts` (key cards + matchups persistidos).
3. ✅ Navegación + pantalla mínima: repartir, decidir, ver puntuación.
4. ✅ Sheet de configuración (key cards, líder rival, matchup).
5. ✅ Stats de sesión + modo simulación.
6. ✅ i18n en/es, `npm run typecheck`, verificación en el preview web.
7. ✅ Entrada en `AGENTS.md`.

## 8. Decisiones tomadas y por qué

- **Un solo mulligan.** Es la regla real del juego: devuelves las 5, robas 5
  nuevas, y ahí acaba. La segunda mano se muestra pero ya no se decide.
- **El usuario decide antes de ver la nota.** Si enseñamos la puntuación primero
  no entrena nada, sólo se lee. El valor está en comparar tu juicio con el del
  scorer.
- **Las key cards las marca el usuario.** Derivarlas automáticamente (por coste,
  rareza o cantidad de copias) daría una respuesta plausible y equivocada, y la
  nota del Vault dice literalmente que las key cards salen de reps contra ese
  matchup concreto.
- **Máximo 4 key cards por mazo** (`MAX_KEY_CARDS`). No es un límite técnico,
  es el framework: la nota habla de 2–4 cartas que deciden el matchup. Si puedes
  marcar veinte, todas las manos tienen "una key card" y el factor deja de medir.
- **La config no se sincroniza.** Vive en su propia clave de AsyncStorage, fuera
  de `Deck`, para no tocar la forma que sincroniza con Supabase por algo que es
  material de entrenamiento local. Si algún día se quiere en la nube, se le da
  un dominio propio en el `syncBus`.
- **No se gatea.** El guardrail del proyecto dice que la construcción de mazos
  nunca se gatea; esto es una herramienta de mazos.

## 9. Riesgos / cosas que pueden salir mal

- **Datos de coste incompletos.** Si `card.cost` viene `null` en cartas que no
  son líderes, la curva se calcula mal. Hay que comprobarlo contra `index.json`
  antes de fiarse del scorer.
- **Mazos incompletos.** Un mazo con menos de 50 cartas se puede simular igual,
  pero las probabilidades no son las reales. Avisar en la UI.
- **Los pesos son un punto de partida, no verdad revelada.** Salen del framework
  de la nota, pero habrá que calibrarlos jugando. Deben vivir en constantes
  exportadas y con nombre, no incrustados en la fórmula.
