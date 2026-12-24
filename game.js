const DB_URL = "https://svoyak-a071b-default-rtdb." + "europe-west1.firebasedatabase.app";
// Открытый зеркальный датасет вопросов на GitHub
const REMOTE_DB_URL = "https://raw.githubusercontent." + "com/v-v-k/svoya-igra-questions/master/questions.json";

const MINIMAL_STUB = {
  title: "Базовый тест (загрузите .siq или обновите базу)",
  rounds: [
    {
      name: "Раунд 1",
      themes: [
        { name: "Тест", questions: [
          { price: 100, text: "Загрузите свой пакет .siq в меню выше или нажмите «Обновить вопросы».", answer: "Готово" }
        ]}
      ]
    }
  ],
  final: {
    name: "Финал",
    themes: [
      { name: "Финал", text: "Какая река является самой длинной в Европе?", answer: "Волга" }
    ]
  }
};

let pack = JSON.parse(JSON.stringify(MINIMAL_STUB));
let cachedRemoteQuestions = null;
let voiceEnabled = true;
let roomPin = String(Math.floor(1000 + Math.random() * 9000));
const processedActions = new Set();

const state = {
  phase: "LOBBY",
  players: {},
  player_order: [],
  active_player: null,
  round_idx: 0,
  used_questions: [],
  current_q: null,
  buzzer_winner: null,
  blocked_players: [],
  votes: {},
  host_speech: "Студия готова. Отсканируйте QR-код или введите PIN с экрана.",
  final_themes: [],
  final_question: null,
  reveal_order: [],
  reveal_idx: 0,
  reveal_pid: null
};

let timerInterval = null;

function speak(text, onDone) {
  document.getElementById("host-speech").textContent = text;
  const avatar = document.getElementById("host-avatar");

  if (!voiceEnabled || !("speechSynthesis" in window)) {
    if (onDone) setTimeout(onDone, Math.min(4000, Math.max(1500, text.length * 45)));
    return;
  }

  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = "ru-RU";
  utter.rate = 1.05;

  utter.onstart = () => avatar.classList.add("talking");
  utter.onend = () => {
    avatar.classList.remove("talking");
    if (onDone) onDone();
  };
  utter.onerror = () => {
    avatar.classList.remove("talking");
    if (onDone) onDone();
  };

  window.speechSynthesis.speak(utter);
}

// --- ЗАГРУЗКА СВЕЖИХ ВОПРОСОВ ИЗ ОТКРЫТОГО API / GITHUB ---
async function buildRandomOnlinePack(categoryFilter = "classic") {
  const info = document.getElementById("pack-info");
  const labels = {
    newyear: "Новогодняя и зимняя",
    music: "Музыка, кино и игры",
    classic: "Классическая эрудиция"
  };

  info.textContent = "Получение тем из открытой базы...";

  try {
    if (!cachedRemoteQuestions) {
      // Пробуем загрузить с GitHub, если недоступно — берём случайные пакеты из открытого API db.chgk.info
      try {
        const res = await fetch(REMOTE_DB_URL);
        if (!res.ok) throw new Error("GitHub fallback");
        cachedRemoteQuestions = await res.json();
      } catch {
        const chgkRes = await fetch("https://db.chgk." + "info/xml/random/types5/limit80");
        const xmlText = await chgkRes.text();
        cachedRemoteQuestions = parseChgkXmlToTopics(xmlText);
      }
    }

    const byTheme = {};
    for (const item of cachedRemoteQuestions) {
      const tName = (item.topic || item.theme || "").trim();
      const qText = (item.question || item.text || "").trim();
      const qAns = (item.answer || "").trim();
      if (!tName || !qText || !qAns || qText.length > 260) continue;
      if (!byTheme[tName]) byTheme[tName] = [];
      byTheme[tName].push({ text: qText, answer: qAns });
    }

    const played = new Set(JSON.parse(localStorage.getItem("svoyak_played_themes") || "[]"));
    let allThemes = Object.entries(byTheme)
      .filter(([name, qs]) => qs.length >= 5 && !played.has(name))
      .map(([name, qs]) => ({ name, questions: qs.slice(0, 5) }));

    if (allThemes.length < 16) {
      localStorage.removeItem("svoyak_played_themes");
      allThemes = Object.entries(byTheme)
        .filter(([, qs]) => qs.length >= 5)
        .map(([name, qs]) => ({ name, questions: qs.slice(0, 5) }));
    }

    const keywords = {
      newyear: /нов(ый|ого)|зим|снег|мороз|ёлк|праздн|рождеств|январ|декабр|сказк/i,
      music: /музык|песн|кино|фильм|игр|актёр|групп|рок|поп|сериал|мульт/i,
      classic: /.*/
    };
    const rx = keywords[categoryFilter] || /.*/;
    const matched = allThemes.filter(t => rx.test(t.name));
    const others = allThemes.filter(t => !rx.test(t.name));

    const pool = [
      ...matched.sort(() => Math.random() - 0.5),
      ...others.sort(() => Math.random() - 0.5)
    ];

    if (pool.length < 16) throw new Error("Недостаточно тем в ответе");

    const chosen = pool.slice(0, 16);
    localStorage.setItem("svoyak_played_themes", JSON.stringify([...played, ...chosen.map(t => t.name)].slice(-500)));

    const rounds = [0, 1, 2].map(rIdx => {
      const mult = rIdx + 1;
      return {
        name: `Раунд ${mult}`,
        themes: chosen.slice(rIdx * 5, rIdx * 5 + 5).map(t => ({
          name: t.name,
          questions: t.questions.map((q, idx) => ({
            price: (idx + 1) * 100 * mult,
            text: q.text,
            answer: q.answer
          }))
        }))
      };
    });

    const finalThemes = pool.slice(15, 20).map(t => ({
      name: t.name,
      text: t.questions[t.questions.length - 1].text,
      answer: t.questions[t.questions.length - 1].answer
    }));

    pack = { title: `${labels[categoryFilter]} (Онлайн-база)`, rounds, final: { name: "Финальный раунд", themes: finalThemes } };
    info.textContent = `Загружено: ${pack.title} — 3 раунда по 5 тем`;
  } catch (e) {
    info.textContent = "Онлайн-база недоступна — загрузите готовый .siq файл выше";
  }
}

function parseChgkXmlToTopics(xmlStr) {
  const doc = new DOMParser().parseFromString(xmlStr, "text/xml");
  const qNodes = Array.from(doc.getElementsByTagName("question"));
  const result = [];
  qNodes.forEach((node, i) => {
    const q = node.getElementsByTagName("Question")[0]?.textContent?.trim();
    const a = node.getElementsByTagName("Answer")[0]?.textContent?.trim();
    const topic = node.getElementsByTagName("TourTitle")[0]?.textContent?.trim() || `Тема №${Math.floor(i / 5) + 1}`;
    if (q && a) result.push({ topic, question: q, answer: a });
  });
  return result;
}

document.getElementById("preset-select").addEventListener("change", async (e) => {
  cachedRemoteQuestions = null;
  await buildRandomOnlinePack(e.target.value);
  speak("Выбрана тематика: " + pack.title);
});
document.getElementById("pack-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const info = document.getElementById("pack-info");

  try {
    if (file.name.endsWith(".json")) {
      const txt = await file.text();
      pack = JSON.parse(txt);
    } else if (file.name.endsWith(".siq")) {
      const zip = await JSZip.loadAsync(file);
      const xmlStr = await zip.file("content.xml").async("string");
      pack = parseSiqXml(xmlStr, file.name);
    }
    info.textContent = "Пакет: " + (pack.title || file.name);
    speak("Загружен пакет: " + (pack.title || file.name));
  } catch (err) {
    info.textContent = "Ошибка чтения файла. Оставлен текущий пакет.";
    console.error(err);
  }
});

function parseSiqXml(xmlStr, fallbackName) {
  const doc = new DOMParser().parseFromString(xmlStr, "text/xml");
  const pkg = doc.getElementsByTagName("package")[0];
  const title = pkg ? (pkg.getAttribute("name") || fallbackName) : fallbackName;
  const roundNodes = Array.from(doc.getElementsByTagName("round"));

  const rounds = [];
  let finalData = null;

  roundNodes.forEach(rNode => {
    const rName = rNode.getAttribute("name") || "Раунд";
    const rType = rNode.getAttribute("type") || "standart";
    const themeNodes = Array.from(rNode.getElementsByTagName("theme"));
    const themes = [];

    themeNodes.forEach(tNode => {
      const tName = tNode.getAttribute("name") || "Тема";
      const qNodes = Array.from(tNode.getElementsByTagName("question"));
      const questions = [];

      qNodes.forEach(qNode => {
        const price = parseInt(qNode.getAttribute("price") || "100", 10);
        const atoms = Array.from(qNode.getElementsByTagName("atom"));
        const textParts = atoms
          .filter(a => !a.getAttribute("type") || a.getAttribute("type") === "say" || a.getAttribute("type") === "text")
          .map(a => a.textContent.trim())
          .filter(Boolean);
        const qText = textParts.join(" ") || "[Медиа-вопрос из пакета]";

        const ansNodes = Array.from(qNode.getElementsByTagName("answer"));
        const ans = ansNodes.length && ansNodes[0].textContent ? ansNodes[0].textContent.trim() : "Нет ответа";

        questions.push({ price, text: qText, answer: ans });
      });

      if (questions.length) themes.push({ name: tName, questions });
    });

    if (rType === "final" && themes.length) {
      finalData = {
        name: rName,
        themes: themes.map(t => ({ name: t.name, text: t.questions[0].text, answer: t.questions[0].answer }))
      };
    } else if (themes.length) {
      rounds.push({ name: rName, themes });
    }
  });

  if (!finalData && rounds.length) {
    const lastThemes = rounds[rounds.length - 1].themes.slice(0, 5);
    finalData = {
      name: "Финальный раунд",
      themes: lastThemes.map(t => {
        const lastQ = t.questions[t.questions.length - 1];
        return { name: t.name, text: lastQ.text, answer: lastQ.answer };
      })
    };
  }

  return { title, rounds, final: finalData };
}

function loadScript(url) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = url;
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

let pollTimer = null;

async function initRoom() {
  document.getElementById("room-pin").textContent = roomPin;
  try {
    await loadScript("https://cdnjs.cloudflare." + "com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js");
    await loadScript("https://cdnjs.cloudflare." + "com/ajax/libs/jszip/3.10.1/jszip.min.js");

    renderQR();
    await buildRandomOnlinePack(document.getElementById("preset-select").value);

    await fetch(`${DB_URL}/rooms/${roomPin}.json`, { method: "DELETE" });
    await broadcast();
    speak(state.host_speech);

    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(pollActions, 300);
  } catch (e) {
    document.getElementById("host-speech").textContent = "Ошибка запуска студии. Проверьте подключение к сети.";
    console.error(e);
  }
}

function renderQR() {
  const qrBox = document.getElementById("qrcode");
  qrBox.innerHTML = "";
  const playUrl = new URL("play.html", window.location.href);
  playUrl.searchParams.set("pin", roomPin);
  new QRCode(qrBox, { text: playUrl.toString(), width: 170, height: 170 });
}

async function pollActions() {
  try {
    const res = await fetch(`${DB_URL}/rooms/${roomPin}/actions.json`);
    const actions = await res.json();
    if (!actions) return;

    const keys = Object.keys(actions).sort();
    for (const k of keys) {
      if (!processedActions.has(k)) {
        processedActions.add(k);
        handleAction(actions[k]);
        fetch(`${DB_URL}/rooms/${roomPin}/actions/${k}.json`, { method: "DELETE" });
      }
    }
  } catch (e) {}
}

async function broadcast() {
  const curRound = pack.rounds[state.round_idx] || null;
  const board = curRound ? curRound.themes.map((t, tIdx) => ({
    idx: tIdx,
    name: t.name,
    questions: t.questions.map((q, qIdx) => ({
      idx: qIdx,
      price: q.price,
      used: state.used_questions.includes(`${state.round_idx}_${tIdx}_${qIdx}`)
    }))
  })) : [];

  const payload = {
    phase: state.phase,
    players: state.players,
    active_player: state.active_player,
    board,
    buzzer_winner: state.buzzer_winner,
    blocked_players: state.blocked_players,
    votes: state.votes,
    final_themes: state.final_themes,
    reveal_pid: state.reveal_pid
  };

  renderTV(board);
  await fetch(`${DB_URL}/rooms/${roomPin}/state.json`, {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

function handleAction(msg) {
  const { pid, action } = msg;

  if (action === "join") {
    if (state.phase !== "LOBBY" && !state.players[pid]) return;
    if (!state.players[pid]) {
      const cleanName = String(msg.name || "Игрок").trim().slice(0, 15);
      state.players[pid] = { name: cleanName, score: 0, bet: null, final_ans: "" };
      state.player_order.push(pid);
      if (!state.active_player) state.active_player = pid;
      document.getElementById("btn-start").disabled = false;
      speak(`К нам присоединился ${cleanName}.`);
    }
    broadcast();
    return;
  }

  if (!state.players[pid]) return;

  if (action === "pick_question" && state.phase === "BOARD" && pid === state.active_player) {
    const key = `${state.round_idx}_${msg.t_idx}_${msg.q_idx}`;
    if (state.used_questions.includes(key)) return;
    state.used_questions.push(key);

    const theme = pack.rounds[state.round_idx].themes[msg.t_idx];
    const q = theme.questions[msg.q_idx];
    state.current_q = { theme: theme.name, price: q.price, text: q.text, answer: q.answer };
    state.blocked_players = [];
    state.votes = {};
    state.buzzer_winner = null;
    state.phase = "READING";
    broadcast();

    speak(`Тема ${theme.name}, за ${q.price}. ${q.text}`, () => {
      if (state.phase === "READING") {
        state.phase = "BUZZING";
        startTimer(12, "timer-fill", () => {
          state.phase = "SHOW_ANSWER";
          broadcast();
          speak(`Время вышло. Правильный ответ: ${state.current_q.answer}`, () => {
            setTimeout(() => advanceAfterQuestion("Продолжаем игру. Выбирайте вопрос."), 2500);
          });
        });
        broadcast();
        speak("Можно отвечать.");
      }
    });
  } else if (action === "buzz" && state.phase === "BUZZING" && !state.blocked_players.includes(pid)) {
    clearTimer();
    state.buzzer_winner = pid;
    state.phase = "ANSWERING";
    broadcast();
    speak(`Отвечает ${state.players[pid].name}.`);
  } else if (action === "reveal_answer" && state.phase === "ANSWERING" && pid === state.buzzer_winner) {
    state.phase = "SHOW_ANSWER";
    state.votes = {};
    broadcast();
    speak(`Правильный ответ: ${state.current_q.answer}. Игроки голосуют.`);
  } else if (action === "judge" && state.phase === "SHOW_ANSWER" && state.buzzer_winner) {
    state.votes[pid] = Boolean(msg.correct);
    const totalPlayers = state.player_order.length;
    const votedCount = Object.keys(state.votes).length;

    if (votedCount < totalPlayers) {
      broadcast();
      return;
    }

    const yesCount = Object.values(state.votes).filter(Boolean).length;
    const noCount = votedCount - yesCount;
    const isCorrect = yesCount >= noCount;

    const ansPid = state.buzzer_winner;
    const price = state.current_q.price;
    const pName = state.players[ansPid].name;
    state.votes = {};

    if (isCorrect) {
      state.players[ansPid].score += price;
      state.active_player = ansPid;
      advanceAfterQuestion(`Засчитано. ${pName}, плюс ${price}. Выбирайте следующий вопрос.`);
    } else {
      state.players[ansPid].score -= price;
      state.blocked_players.push(ansPid);
      if (state.blocked_players.length < state.player_order.length) {
        state.buzzer_winner = null;
        state.phase = "BUZZING";
        startTimer(10, "timer-fill", () => {
          state.phase = "SHOW_ANSWER";
          broadcast();
          speak(`Время вышло. Правильный ответ: ${state.current_q.answer}`, () => {
            setTimeout(() => advanceAfterQuestion("Идём дальше. Выбирайте вопрос."), 2500);
          });
        });
        broadcast();
        speak(`Ответ не засчитан, ${pName}, минус ${price}. Кто ещё ответит?`);
      } else {
        advanceAfterQuestion(`Ответ не засчитан. Никто не угадал, переходим дальше.`);
      }
    }
  }
  else if (action === "ban_theme" && state.phase === "FINAL_BAN" && pid === state.active_player) {
    if (msg.idx >= 0 && msg.idx < state.final_themes.length && state.final_themes.length > 1) {
      const removed = state.final_themes.splice(msg.idx, 1)[0];
      const nextIdx = (state.player_order.indexOf(pid) + 1) % state.player_order.length;
      state.active_player = state.player_order[nextIdx];

      if (state.final_themes.length === 1) {
        state.final_question = state.final_themes[0];
        state.phase = "FINAL_BET";
        broadcast();
        speak(`Убрана тема ${removed.name}. В финале играет тема: ${state.final_question.name}. Делайте ставки.`);
      } else {
        const nextName = state.players[state.active_player].name;
        broadcast();
        speak(`Убрана тема ${removed.name}. Следующую тему убирает ${nextName}.`);
      }
    }
  } else if (action === "place_bet" && state.phase === "FINAL_BET") {
    const maxBet = Math.max(100, state.players[pid].score);
    state.players[pid].bet = Math.max(1, Math.min(parseInt(msg.bet, 10) || 1, maxBet));
    const allBet = state.player_order.every(id => state.players[id].bet !== null);
    if (allBet) {
      state.phase = "FINAL_Q";
      broadcast();
      speak(`Ставки сделаны. Финальный вопрос: ${state.final_question.text}`, () => {
        if (state.phase === "FINAL_Q") {
          startTimer(30, "final-timer-fill", startFinalReveal);
        }
      });
    } else {
      broadcast();
    }
  } else if (action === "submit_final_answer" && state.phase === "FINAL_Q") {
    state.players[pid].final_ans = String(msg.answer || "—").trim() || "—";
    const allAns = state.player_order.every(id => state.players[id].final_ans !== "");
    if (allAns) {
      clearTimer();
      startFinalReveal();
    } else {
      broadcast();
    }
  } else if (action === "judge_final" && state.phase === "FINAL_REVEAL" && state.reveal_pid) {
    state.votes[pid] = Boolean(msg.correct);
    const totalPlayers = state.player_order.length;
    const votedCount = Object.keys(state.votes).length;

    if (votedCount < totalPlayers) {
      broadcast();
      return;
    }

    const yesCount = Object.values(state.votes).filter(Boolean).length;
    const noCount = votedCount - yesCount;
    const isCorrect = yesCount >= noCount;

    const targetPid = state.reveal_pid;
    const bet = state.players[targetPid].bet || 0;
    state.players[targetPid].score += isCorrect ? bet : -bet;
    state.votes = {};
    state.reveal_idx += 1;

    if (state.reveal_idx >= state.reveal_order.length) {
      finishGame();
    } else {
      state.reveal_pid = state.reveal_order[state.reveal_idx];
      const nextP = state.players[state.reveal_pid];
      broadcast();
      speak(`Ответ игрока ${nextP.name}: ${nextP.final_ans}. Голосуем.`);
    }
  }
}

function advanceAfterQuestion(speechText) {
  clearTimer();
  const curRound = pack.rounds[state.round_idx];
  const totalQ = curRound.themes.reduce((acc, t) => acc + t.questions.length, 0);
  const usedInRound = state.used_questions.filter(k => k.startsWith(`${state.round_idx}_`)).length;
  state.current_q = null;

  if (usedInRound >= totalQ) {
    if (state.round_idx + 1 < pack.rounds.length) {
      state.round_idx += 1;
      state.phase = "BOARD";
      broadcast();
      speak(`Переходим в ${pack.rounds[state.round_idx].name}.`);
    } else if (pack.final && pack.final.themes && pack.final.themes.length) {
      state.phase = "FINAL_BAN";
      state.final_themes = JSON.parse(JSON.stringify(pack.final.themes));
      state.active_player = [...state.player_order].sort((a, b) => state.players[a].score - state.players[b].score)[0];
      const pName = state.players[state.active_player].name;
      broadcast();
      speak(`Финальный раунд. ${pName}, уберите первую ненужную тему.`);
    } else {
      finishGame();
    }
  } else {
    state.phase = "BOARD";
    broadcast();
    speak(speechText);
  }
}

function startFinalReveal() {
  state.phase = "FINAL_REVEAL";
  state.votes = {};
  state.reveal_order = [...state.player_order].sort((a, b) => state.players[a].score - state.players[b].score);
  state.reveal_idx = 0;
  state.reveal_pid = state.reveal_order[0];
  const firstP = state.players[state.reveal_pid];
  broadcast();
  speak(`Вскрываем ответы. Правильный ответ: ${state.final_question.answer}. Игрок ${firstP.name} написал: ${firstP.final_ans}. Голосуем.`);
}

function finishGame() {
  clearTimer();
  state.phase = "GAME_OVER";
  state.current_q = null;
  state.buzzer_winner = null;
  state.reveal_pid = null;
  state.votes = {};
  const sorted = Object.values(state.players).sort((a, b) => b.score - a.score);
  broadcast();
  if (sorted.length) {
    speak(`Игра окончена. Победитель — ${sorted[0].name} со счётом ${sorted[0].score}.`);
  } else {
    speak("Игра завершена.");
  }
}

async function resetNewGame() {
  clearTimer();
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  await fetch(`${DB_URL}/rooms/${roomPin}.json`, { method: "DELETE" });

  roomPin = String(Math.floor(1000 + Math.random() * 9000));
  document.getElementById("room-pin").textContent = roomPin;
  processedActions.clear();

  state.phase = "LOBBY";
  state.players = {};
  state.player_order = [];
  state.active_player = null;
  state.round_idx = 0;
  state.used_questions = [];
  state.current_q = null;
  state.buzzer_winner = null;
  state.blocked_players = [];
  state.votes = {};
  state.final_themes = [];
  state.final_question = null;
  state.reveal_order = [];
  state.reveal_idx = 0;
  state.reveal_pid = null;

  document.getElementById("btn-start").disabled = true;
  renderQR();
  await buildRandomOnlinePack(document.getElementById("preset-select").value);
  await broadcast();
  speak("Новая комната открыта. Подключайтесь по новому PIN-коду.");
}

function startTimer(seconds, barId, onExpire) {
  clearTimer();
  const bar = document.getElementById(barId);
  const start = Date.now();
  const duration = seconds * 1000;
  bar.style.width = "100%";

  timerInterval = setInterval(() => {
    const left = Math.max(0, duration - (Date.now() - start));
    bar.style.width = ((left / duration) * 100) + "%";
    if (left <= 0) {
      clearTimer();
      onExpire();
    }
  }, 100);
}

function clearTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}
document.getElementById("btn-start").onclick = () => {
  if (!state.player_order.length) return;
  state.phase = "BOARD";
  const pName = state.players[state.active_player].name;
  broadcast();
  speak(`Начинаем игру. ${pName}, выбирайте тему и стоимость.`);
};

document.getElementById("btn-end-game").onclick = () => {
  if (state.phase !== "GAME_OVER") {
    finishGame();
  }
};

document.getElementById("btn-new-game").onclick = () => {
  resetNewGame();
};

document.getElementById("btn-mute").onclick = (e) => {
  voiceEnabled = !voiceEnabled;
  e.target.textContent = voiceEnabled ? "Звук: ВКЛ" : "Звук: ВЫКЛ";
  if (!voiceEnabled && "speechSynthesis" in window) window.speechSynthesis.cancel();
};

function renderTV(board) {
  const screens = ["screen-lobby", "screen-board-wrap", "screen-question", "screen-final"];
  let activeScreen = "screen-lobby";
  if (state.phase === "BOARD") activeScreen = "screen-board-wrap";
  else if (["READING", "BUZZING", "ANSWERING", "SHOW_ANSWER"].includes(state.phase)) activeScreen = "screen-question";
  else if (state.phase.startsWith("FINAL_") || state.phase === "GAME_OVER") activeScreen = "screen-final";

  screens.forEach(s => document.getElementById(s).classList.toggle("hidden", s !== activeScreen));

  if (activeScreen === "screen-board-wrap") {
    const curRound = pack.rounds[state.round_idx];
    document.getElementById("round-title").textContent = curRound ? curRound.name : "Раунд";
    const el = document.getElementById("screen-board");
    el.innerHTML = "";
    board.forEach(t => {
      const row = document.createElement("div");
      row.className = "board-row";
      row.style.gridTemplateColumns = `320px repeat(${t.questions.length}, 1fr)`;
      row.innerHTML = `<div class="theme-cell">${t.name}</div>` +
        t.questions.map(q => `<div class="price-cell ${q.used ? 'used' : ''}">${q.price}</div>`).join("");
      el.appendChild(row);
    });
  } else if (activeScreen === "screen-question" && state.current_q) {
    const box = document.getElementById("screen-question");
    box.classList.toggle("buzz-open", state.phase === "BUZZING");
    document.getElementById("q-meta").textContent = `${state.current_q.theme} — ${state.current_q.price}`;
    document.getElementById("q-text").textContent = state.current_q.text;
    const ansEl = document.getElementById("q-answer");
    ansEl.classList.toggle("hidden", state.phase !== "SHOW_ANSWER");
    const voted = Object.keys(state.votes).length;
    const total = state.player_order.length;
    ansEl.innerHTML = `Ответ: ${state.current_q.answer}` +
      (state.buzzer_winner ? `<div style="font-size:1rem; color:var(--muted); margin-top:8px;">Проголосовало: ${voted} из ${total}</div>` : "");
  } else if (activeScreen === "screen-final") {
    const themesEl = document.getElementById("final-themes-list");
    const qTextEl = document.getElementById("final-q-text");
    const timerBox = document.getElementById("final-timer-box");
    const revBox = document.getElementById("final-reveal-box");

    themesEl.classList.toggle("hidden", state.phase !== "FINAL_BAN");
    qTextEl.classList.toggle("hidden", !["FINAL_Q", "FINAL_REVEAL"].includes(state.phase));
    timerBox.classList.toggle("hidden", state.phase !== "FINAL_Q");
    revBox.classList.toggle("hidden", !["FINAL_REVEAL", "GAME_OVER"].includes(state.phase));

    if (state.phase === "FINAL_BAN") {
      document.getElementById("final-meta").textContent = "Финал — Вычеркивание тем";
      themesEl.innerHTML = state.final_themes.map(t => `<div class="final-theme-card">${t.name}</div>`).join("");
    } else if (state.phase === "FINAL_BET") {
      document.getElementById("final-meta").textContent = `Тема финала: ${state.final_question.name} — Игроки делают ставки`;
    } else if (state.phase === "FINAL_Q") {
      document.getElementById("final-meta").textContent = `Финал: ${state.final_question.name}`;
      qTextEl.textContent = state.final_question.text;
    } else if (state.phase === "FINAL_REVEAL" && state.reveal_pid) {
      const p = state.players[state.reveal_pid];
      const voted = Object.keys(state.votes).length;
      const total = state.player_order.length;
      document.getElementById("final-meta").textContent = `Проверка ответов (${state.reveal_idx + 1} из ${state.reveal_order.length})`;
      qTextEl.textContent = `Правильный ответ: ${state.final_question.answer}`;
      revBox.innerHTML = `Игрок <b>${p.name}</b>: «${p.final_ans}» (Ставка: ${p.bet})<div style="font-size:1rem; color:var(--muted); margin-top:8px;">Проголосовало: ${voted} из ${total}</div>`;
    } else if (state.phase === "GAME_OVER") {
      document.getElementById("final-meta").textContent = "Итоги игры";
      const sorted = Object.values(state.players).sort((a, b) => b.score - a.score);
      revBox.innerHTML = sorted.length
        ? sorted.map((p, i) => `<div>${i + 1}. <b>${p.name}</b> — ${p.score}</div>`).join("")
        : "Игроки не успели набрать очки";
    }
  }

  const pBar = document.getElementById("players-bar");
  if (!state.player_order.length) {
    pBar.innerHTML = `<div style="color:var(--muted); align-self:center; font-size:0.95rem;">Ожидание подключения игроков...</div>`;
  } else {
    pBar.innerHTML = state.player_order.map(pid => {
      const p = state.players[pid];
      const isAct = pid === state.active_player && ["BOARD", "FINAL_BAN"].includes(state.phase);
      const isAns = pid === state.buzzer_winner || pid === state.reveal_pid;
      return `<div class="player-card ${isAct ? 'active' : ''} ${isAns ? 'answering' : ''}"><div class="player-name">${p.name}</div><div class="player-score">${p.score}</div></div>`;
    }).join("");
  }
}

initRoom();
