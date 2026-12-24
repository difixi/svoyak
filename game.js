// --- ВСТРОЕННЫЙ ДЕМО-ПАКЕТ ---
const DEMO_PACK = {
  title: "Демо-пакет (Встроенный)",
  rounds: [
    {
      name: "Раунд 1",
      themes: [
        {
          name: "Космос",
          questions: [
            { price: 100, text: "Именно эта планета Солнечной системы ближе всего к Солнцу.", answer: "Меркурий" },
            { price: 200, text: "Так называется первый искусственный спутник Земли, запущенный в 1957 году.", answer: "Спутник-1" },
            { price: 300, text: "Эта планета известна своими яркими кольцами из льда и пыли.", answer: "Сатурн" }
          ]
        },
        {
          name: "Кино и игры",
          questions: [
            { price: 100, text: "Итальянский водопроводчик в красной кепке, созданный Сигэру Миямото.", answer: "Марио" },
            { price: 200, text: "В этом фильме Кристофера Нолана герои погружаются в многоуровневые сны.", answer: "Начало" },
            { price: 300, text: "Охотник на чудовищ из Ривии по имени Геральт.", answer: "Ведьмак" }
          ]
        },
        {
          name: "IT и железо",
          questions: [
            { price: 100, text: "Единица измерения информации, состоящая из 8 бит.", answer: "Байт" },
            { price: 200, text: "Язык программирования, названный в честь британского комедийного шоу.", answer: "Python" },
            { price: 300, text: "Протокол, который превращает доменное имя сайта в IP-адрес.", answer: "DNS" }
          ]
        }
      ]
    }
  ],
  final: {
    name: "Финальный раунд",
    themes: [
      { name: "Изобретения", text: "В 1876 году этот изобретатель запатентовал устройство, первые слова по которому были: «Мистер Ватсон, идите сюда».", answer: "Александр Белл" },
      { name: "География", text: "Эта река является самой длинной в Европе.", answer: "Волга" },
      { name: "Литература", text: "Автор романа «Мастер и Маргарита».", answer: "Михаил Булгаков" }
    ]
  }
};

// --- СОСТОЯНИЕ ИГРЫ ---
let pack = JSON.parse(JSON.stringify(DEMO_PACK));
let voiceEnabled = true;
const roomPin = String(Math.floor(1000 + Math.random() * 9000));
const conns = {}; // pid -> DataConnection

const state = {
  phase: "LOBBY", // LOBBY, BOARD, READING, BUZZING, ANSWERING, SHOW_ANSWER, FINAL_BAN, FINAL_BET, FINAL_Q, FINAL_REVEAL, GAME_OVER
  players: {},    // pid -> { name, score, bet, final_ans }
  player_order: [],
  active_player: null,
  round_idx: 0,
  used_questions: [],
  current_q: null,
  buzzer_winner: null,
  blocked_players: [],
  host_speech: "Добро пожаловать! Отсканируйте QR-код или введите PIN с экрана на телефоне.",
  final_themes: [],
  final_question: null,
  reveal_order: [],
  reveal_idx: 0,
  reveal_pid: null
};

let timerInterval = null;

// --- ОЗВУЧКА И АНИМАЦИЯ ВЕДУЩЕГО ---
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

// --- ПАРСЕР .SIQ И .JSON В БРАУЗЕРЕ ---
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
    info.textContent = "Ошибка чтения файла! Оставлен демо-пакет.";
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
    const lastThemes = rounds[rounds.length - 1].themes.slice(0, 4);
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

// --- НАДЁЖНАЯ ЗАГРУЗКА БИБЛИОТЕК И ЗАПУСК КОМНАТЫ ---
function loadScript(url) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = url;
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

let peer = null;

async function initRoom() {
  document.getElementById("room-pin").textContent = roomPin;
  try {
    await loadScript("https://cdnjs.cloudflare." + "com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js");
    await loadScript("https://cdnjs.cloudflare." + "com/ajax/libs/jszip/3.10.1/jszip.min.js");
    await loadScript("https://unpkg." + "com/peerjs@1.5.4/dist/peerjs.min.js");

    const playUrl = new URL("play.html", window.location.href);
    playUrl.searchParams.set("pin", roomPin);
    new QRCode(document.getElementById("qrcode"), { text: playUrl.toString(), width: 170, height: 170 });

    peer = new Peer("svoyak-room-" + roomPin);
    peer.on("open", () => {
      speak(state.host_speech);
    });
    peer.on("connection", (conn) => {
      conn.on("data", (msg) => handleAction(conn, msg));
    });
  } catch (e) {
    document.getElementById("host-speech").textContent = "Ошибка загрузки библиотек! Проверьте интернет или VPN.";
    console.error(e);
  }
}

initRoom();


function broadcast() {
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
    final_themes: state.final_themes,
    reveal_pid: state.reveal_pid
  };

  Object.values(conns).forEach(c => {
    if (c.open) c.send(payload);
  });
  renderTV(board);
}
// --- ЛОГИКА ДЕЙСТВИЙ ИГРОКОВ ---
function handleAction(conn, msg) {
  const { pid, action } = msg;

  if (action === "join") {
    if (state.phase !== "LOBBY" && !state.players[pid]) {
      conn.send({ error: "Игра уже началась, вход закрыт!" });
      return;
    }
    conns[pid] = conn;
    if (!state.players[pid]) {
      const cleanName = String(msg.name || "Игрок").trim().slice(0, 15);
      state.players[pid] = { name: cleanName, score: 0, bet: null, final_ans: "" };
      state.player_order.push(pid);
      if (!state.active_player) state.active_player = pid;
      document.getElementById("btn-start").disabled = false;
      speak(`К нам присоединился ${cleanName}!`);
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
    state.buzzer_winner = null;
    state.phase = "READING";
    broadcast();

    speak(`Тема ${theme.name}, за ${q.price}. ${q.text}`, () => {
      if (state.phase === "READING") {
        state.phase = "BUZZING";
        startTimer(12, "timer-fill", () => {
          state.phase = "SHOW_ANSWER";
          broadcast();
          speak(`Время вышло! Правильный ответ: ${state.current_q.answer}`, () => {
            setTimeout(() => advanceAfterQuestion("Продолжаем игру. Выбирайте вопрос."), 2500);
          });
        });
        broadcast();
        speak("Можно жать на кнопку!");
      }
    });
  } else if (action === "buzz" && state.phase === "BUZZING" && !state.blocked_players.includes(pid)) {
    clearTimer();
    state.buzzer_winner = pid;
    state.phase = "ANSWERING";
    broadcast();
    speak(`Отвечает ${state.players[pid].name}!`);
  } else if (action === "reveal_answer" && state.phase === "ANSWERING" && pid === state.buzzer_winner) {
    state.phase = "SHOW_ANSWER";
    broadcast();
    speak(`Правильный ответ: ${state.current_q.answer}`);
  } else if (action === "judge" && state.phase === "SHOW_ANSWER" && pid === state.buzzer_winner) {
    const price = state.current_q.price;
    const pName = state.players[pid].name;
    if (msg.correct) {
      state.players[pid].score += price;
      state.active_player = pid;
      advanceAfterQuestion(`Верно, ${pName}! Плюс ${price}. Выбирайте следующий вопрос.`);
    } else {
      state.players[pid].score -= price;
      state.blocked_players.push(pid);
      if (state.blocked_players.length < state.player_order.length) {
        state.buzzer_winner = null;
        state.phase = "BUZZING";
        startTimer(10, "timer-fill", () => {
          state.phase = "SHOW_ANSWER";
          broadcast();
          speak(`Время вышло! Правильный ответ: ${state.current_q.answer}`, () => {
            setTimeout(() => advanceAfterQuestion("Идём дальше. Выбирайте вопрос."), 2500);
          });
        });
        broadcast();
        speak(`Неверно, ${pName}, минус ${price}. Кто ещё рискнёт?`);
      } else {
        advanceAfterQuestion(`Неверно, ${pName}. Никто не угадал, переходим дальше.`);
      }
    }
  } else if (action === "ban_theme" && state.phase === "FINAL_BAN" && pid === state.active_player) {
    if (msg.idx >= 0 && msg.idx < state.final_themes.length && state.final_themes.length > 1) {
      const removed = state.final_themes.splice(msg.idx, 1)[0];
      const nextIdx = (state.player_order.indexOf(pid) + 1) % state.player_order.length;
      state.active_player = state.player_order[nextIdx];

      if (state.final_themes.length === 1) {
        state.final_question = state.final_themes[0];
        state.phase = "FINAL_BET";
        broadcast();
        speak(`Убрана тема ${removed.name}. В финале играет тема: ${state.final_question.name}! Делайте ваши ставки.`);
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
      speak(`Ставки сделаны! Внимание, финальный вопрос: ${state.final_question.text}`, () => {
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
  } else if (action === "judge_final" && state.phase === "FINAL_REVEAL" && pid === state.reveal_pid) {
    const bet = state.players[pid].bet || 0;
    state.players[pid].score += msg.correct ? bet : -bet;
    state.reveal_idx += 1;

    if (state.reveal_idx >= state.reveal_order.length) {
      state.phase = "GAME_OVER";
      state.reveal_pid = null;
      const winner = Object.values(state.players).sort((a, b) => b.score - a.score)[0];
      broadcast();
      speak(`Игра окончена! Победитель — ${winner.name} со счётом ${winner.score}!`);
    } else {
      state.reveal_pid = state.reveal_order[state.reveal_idx];
      const nextP = state.players[state.reveal_pid];
      broadcast();
      speak(`Ответ игрока ${nextP.name}: ${nextP.final_ans}. Засчитываем?`);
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
      speak(`Переходим в ${pack.rounds[state.round_idx].name}!`);
    } else if (pack.final && pack.final.themes && pack.final.themes.length) {
      state.phase = "FINAL_BAN";
      state.final_themes = JSON.parse(JSON.stringify(pack.final.themes));
      state.active_player = [...state.player_order].sort((a, b) => state.players[a].score - state.players[b].score)[0];
      const pName = state.players[state.active_player].name;
      broadcast();
      speak(`Финальный раунд! ${pName}, уберите первую ненужную тему.`);
    } else {
      state.phase = "GAME_OVER";
      const winner = Object.values(state.players).sort((a, b) => b.score - a.score)[0];
      broadcast();
      speak(`Все вопросы сыграны! Победитель — ${winner.name}!`);
    }
  } else {
    state.phase = "BOARD";
    broadcast();
    speak(speechText);
  }
}

function startFinalReveal() {
  state.phase = "FINAL_REVEAL";
  state.reveal_order = [...state.player_order].sort((a, b) => state.players[a].score - state.players[b].score);
  state.reveal_idx = 0;
  state.reveal_pid = state.reveal_order[0];
  const firstP = state.players[state.reveal_pid];
  broadcast();
  speak(`Вскрываем ответы! Правильный ответ: ${state.final_question.answer}. Игрок ${firstP.name} написал: ${firstP.final_ans}.`);
}

// --- ТАЙМЕРЫ ---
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

// --- КНОПКИ НА ЭКРАНЕ ТВ ---
document.getElementById("btn-start").onclick = () => {
  if (!state.player_order.length) return;
  state.phase = "BOARD";
  const pName = state.players[state.active_player].name;
  broadcast();
  speak(`Начинаем игру! ${pName}, выбирайте тему и стоимость.`);
};

document.getElementById("btn-mute").onclick = (e) => {
  voiceEnabled = !voiceEnabled;
  e.target.textContent = voiceEnabled ? "🔊 Озвучка: ВКЛ" : "🔇 Озвучка: ВЫКЛ";
  if (!voiceEnabled && "speechSynthesis" in window) window.speechSynthesis.cancel();
};

// --- ОТРИСОВКА ЭКРАНА ТВ ---
function renderTV(board) {
  const screens = ["screen-lobby", "screen-board", "screen-question", "screen-final"];
  let activeScreen = "screen-lobby";
  if (state.phase === "BOARD") activeScreen = "screen-board";
  else if (["READING", "BUZZING", "ANSWERING", "SHOW_ANSWER"].includes(state.phase)) activeScreen = "screen-question";
  else if (state.phase.startsWith("FINAL_") || state.phase === "GAME_OVER") activeScreen = "screen-final";

  screens.forEach(s => document.getElementById(s).classList.toggle("hidden", s !== activeScreen));

  if (activeScreen === "screen-board") {
    const el = document.getElementById("screen-board");
    el.innerHTML = "";
    board.forEach(t => {
      const row = document.createElement("div");
      row.className = "board-row";
      row.style.gridTemplateColumns = `280px repeat(${t.questions.length}, 1fr)`;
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
    ansEl.textContent = `Ответ: ${state.current_q.answer}`;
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
      document.getElementById("final-meta").textContent = `Проверка ответов (${state.reveal_idx + 1} из ${state.reveal_order.length})`;
      qTextEl.textContent = `Правильный ответ: ${state.final_question.answer}`;
      revBox.innerHTML = `Игрок <b>${p.name}</b>: «${p.final_ans}» (Ставка: ${p.bet})`;
    } else if (state.phase === "GAME_OVER") {
      document.getElementById("final-meta").textContent = "Итоги игры";
      const sorted = Object.values(state.players).sort((a, b) => b.score - a.score);
      revBox.innerHTML = sorted.map((p, i) => `<div>${i + 1}. <b>${p.name}</b> — ${p.score}</div>`).join("");
    }
  }

  const pBar = document.getElementById("players-bar");
  if (!state.player_order.length) {
    pBar.innerHTML = `<div style="color:#9db4eb; align-self:center;">Ожидание игроков...</div>`;
  } else {
    pBar.innerHTML = state.player_order.map(pid => {
      const p = state.players[pid];
      const isAct = pid === state.active_player && ["BOARD", "FINAL_BAN"].includes(state.phase);
      const isAns = pid === state.buzzer_winner || pid === state.reveal_pid;
      return `<div class="player-card ${isAct ? 'active' : ''} ${isAns ? 'answering' : ''}"><div class="player-name">${p.name}</div><div class="player-score">${p.score}</div></div>`;
    }).join("");
  }
}
