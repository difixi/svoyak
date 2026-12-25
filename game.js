const DB_URL = "https://svoyak-a071b-default-rtdb." + "europe-west1.firebasedatabase.app";
const QUESTIONS_JSON_URL = "questions.json";

let pack = { title: "Загрузка...", rounds: [], final: { name: "Финал", themes: [] } };
let allQuestionsPool = [];
let voiceEnabled = true;
let liveHostMode = false;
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
let speechFallbackTimer = null;
let questionToken = 0;

// Разблокировка синтезатора речи при первом клике пользователя
document.addEventListener("click", () => {
  if ("speechSynthesis" in window && window.speechSynthesis.paused) {
    window.speechSynthesis.resume();
  }
}, { passive: true });

function speak(text, onDone) {
  document.getElementById("host-speech").textContent = text;
  const avatar = document.getElementById("host-avatar");

  if (speechFallbackTimer) {
    clearTimeout(speechFallbackTimer);
    speechFallbackTimer = null;
  }

  const estimatedMs = Math.min(9000, Math.max(2000, text.length * 65));

  if (!voiceEnabled || !("speechSynthesis" in window)) {
    avatar.classList.remove("talking");
    if (onDone) speechFallbackTimer = setTimeout(onDone, estimatedMs);
    return;
  }

  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = "ru-RU";
  utter.rate = 1.02;

  let finished = false;
  const finishSpeech = () => {
    if (finished) return;
    finished = true;
    if (speechFallbackTimer) clearTimeout(speechFallbackTimer);
    avatar.classList.remove("talking");
    if (onDone) onDone();
  };

  utter.onstart = () => avatar.classList.add("talking");
  utter.onend = finishSpeech;
  utter.onerror = finishSpeech;

  // Страховка на случай, если браузер ТВ заблокировал автозапуск звука без клика
  if (onDone) {
    speechFallbackTimer = setTimeout(finishSpeech, estimatedMs + 1500);
  }

  window.speechSynthesis.speak(utter);
}

async function loadQuestionsDatabase() {
  const info = document.getElementById("pack-info");
  try {
    const res = await fetch(QUESTIONS_JSON_URL + "?t=" + Date.now());
    if (!res.ok) throw new Error("Файл questions.json не найден");
    allQuestionsPool = await res.json();
    buildPackFromPool(document.getElementById("preset-select").value);
  } catch (e) {
    info.textContent = "Проверьте файл questions.json или загрузите .siq в настройках";
    console.error(e);
  }
}

function buildPackFromPool(categoryFilter = "potter") {
  const info = document.getElementById("pack-info");
  const labels = {
    potter: "Гарри Поттер",
    movies_games: "Фильмы и игры",
    memes: "Мемы и интернет",
    newyear: "Новогодняя и зимняя",
    music: "Музыка и хиты",
    classic: "Классическая эрудиция"
  };

  if (!allQuestionsPool.length) return;

  const played = new Set(JSON.parse(localStorage.getItem("svoyak_played_themes") || "[]"));
  let catThemes = allQuestionsPool.filter(
    t => t.category === categoryFilter && !played.has(t.name) && Array.isArray(t.questions) && t.questions.length >= 5
  );

  // Если темы выбранной категории закончились — сбрасываем историю только для этой категории
  if (catThemes.length < 16) {
    const allCatNames = new Set(allQuestionsPool.filter(t => t.category === categoryFilter).map(t => t.name));
    const cleanedPlayed = [...played].filter(name => !allCatNames.has(name));
    localStorage.setItem("svoyak_played_themes", JSON.stringify(cleanedPlayed));
    catThemes = allQuestionsPool.filter(
      t => t.category === categoryFilter && Array.isArray(t.questions) && t.questions.length >= 5
    );
  }

  const priority = catThemes.sort(() => Math.random() - 0.5);
  const rest = allQuestionsPool
    .filter(t => t.category !== categoryFilter && Array.isArray(t.questions) && t.questions.length >= 5)
    .sort(() => Math.random() - 0.5);

  const ordered = [...priority, ...rest];
  if (!ordered.length) return;

  while (ordered.length < 16) {
    ordered.push(...allQuestionsPool.filter(t => Array.isArray(t.questions) && t.questions.length >= 5));
  }

  const chosen = ordered.slice(0, 16);
  const updatedPlayed = new Set(JSON.parse(localStorage.getItem("svoyak_played_themes") || "[]"));
  chosen.forEach(t => updatedPlayed.add(t.name));
  localStorage.setItem("svoyak_played_themes", JSON.stringify([...updatedPlayed].slice(-800)));

  const rounds = [0, 1, 2].map(rIdx => {
    const mult = rIdx + 1;
    return {
      name: `Раунд ${mult}`,
      themes: chosen.slice(rIdx * 5, rIdx * 5 + 5).map(t => ({
        name: t.name,
        questions: t.questions.slice(0, 5).map((q, qIdx) => ({
          price: (qIdx + 1) * 100 * mult,
          text: q.text,
          answer: q.answer,
          image: q.image || ""
        }))
      }))
    };
  });

  const finalThemes = chosen.slice(11, 16).map(t => {
    const lastQ = t.questions[t.questions.length - 1];
    return {
      name: t.name,
      text: lastQ.text,
      answer: lastQ.answer,
      image: lastQ.image || ""
    };
  });

  pack = {
    title: labels[categoryFilter] || "Своя игра",
    rounds,
    final: { name: "Финальный раунд", themes: finalThemes }
  };
  info.textContent = `Тематика: ${pack.title} (3 раунда × 5 тем + финал)`;
}

document.getElementById("preset-select").addEventListener("change", (e) => {
  buildPackFromPool(e.target.value);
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
      pack = await parseSiqArchive(zip, xmlStr, file.name);
    }
    info.textContent = "Загружен пакет: " + (pack.title || file.name);
    document.getElementById("settings-menu").classList.add("hidden");
    speak("Загружен пакет: " + (pack.title || file.name));
  } catch (err) {
    info.textContent = "Ошибка чтения файла. Оставлен текущий пакет.";
    console.error(err);
  }
});

async function parseSiqArchive(zip, xmlStr, fallbackName) {
  const doc = new DOMParser().parseFromString(xmlStr, "text/xml");
  const pkg = doc.getElementsByTagName("package")[0];
  const title = pkg ? (pkg.getAttribute("name") || fallbackName) : fallbackName;
  const roundNodes = Array.from(doc.getElementsByTagName("round"));

  const rounds = [];
  let finalData = null;

  for (const rNode of roundNodes) {
    const rName = rNode.getAttribute("name") || "Раунд";
    const rType = rNode.getAttribute("type") || "standart";
    const themeNodes = Array.from(rNode.getElementsByTagName("theme"));
    const themes = [];

    for (const tNode of themeNodes) {
      const tName = tNode.getAttribute("name") || "Тема";
      const qNodes = Array.from(tNode.getElementsByTagName("question"));
      const questions = [];

      for (const qNode of qNodes) {
        const price = parseInt(qNode.getAttribute("price") || "100", 10);
        const atoms = Array.from(qNode.getElementsByTagName("atom"));
        const textParts = [];
        let imageDataUrl = "";

        for (const a of atoms) {
          const aType = a.getAttribute("type") || "text";
          const val = a.textContent.trim();
          if (aType === "image" && val.startsWith("@")) {
            const imgName = val.slice(1);
            const imgFile = zip.file("Images/" + imgName) || zip.file(imgName);
            if (imgFile) {
              const b64 = await imgFile.async("base64");
              const ext = imgName.split(".").pop().toLowerCase();
              const mime = ext === "png" ? "image/png" : (ext === "gif" ? "image/gif" : "image/jpeg");
              imageDataUrl = `data:${mime};base64,${b64}`;
            }
          } else if (!aType || aType === "say" || aType === "text") {
            if (val) textParts.push(val);
          }
        }

        const qText = textParts.join(" ") || (imageDataUrl ? "Посмотрите на изображение:" : "[Медиа-вопрос из пакета]");
        const ansNodes = Array.from(qNode.getElementsByTagName("answer"));
        const ans = ansNodes.length && ansNodes[0].textContent ? ansNodes[0].textContent.trim() : "Нет ответа";

        questions.push({ price, text: qText, answer: ans, image: imageDataUrl });
      }

      if (questions.length) themes.push({ name: tName, questions });
    }

    if (rType === "final" && themes.length) {
      finalData = {
        name: rName,
        themes: themes.map(t => ({
          name: t.name,
          text: t.questions[0].text,
          answer: t.questions[0].answer,
          image: t.questions[0].image || ""
        }))
      };
    } else if (themes.length) {
      rounds.push({ name: rName, themes });
    }
  }

  if (!finalData && rounds.length) {
    const lastThemes = rounds[rounds.length - 1].themes.slice(0, 5);
    finalData = {
      name: "Финальный раунд",
      themes: lastThemes.map(t => {
        const lastQ = t.questions[t.questions.length - 1];
        return { name: t.name, text: lastQ.text, answer: lastQ.answer, image: lastQ.image || "" };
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
    await loadQuestionsDatabase();

    await fetch(`${DB_URL}/rooms/${roomPin}.json`, { method: "DELETE" });
    await broadcast();
    speak(state.host_speech);

    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(pollActions, 350);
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
  new QRCode(qrBox, { text: playUrl.toString(), width: 190, height: 190 });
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
    live_host: liveHostMode,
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
  try {
    await fetch(`${DB_URL}/rooms/${roomPin}/state.json`, {
      method: "PUT",
      body: JSON.stringify(payload)
    });
  } catch (e) {}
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

    questionToken += 1;
    const myToken = questionToken;

    const theme = pack.rounds[state.round_idx].themes[msg.t_idx];
    const q = theme.questions[msg.q_idx];
    state.current_q = { theme: theme.name, price: q.price, text: q.text, answer: q.answer, image: q.image || "" };
    state.blocked_players = [];
    state.votes = {};
    state.buzzer_winner = null;
    state.phase = "READING";
    broadcast();

    speak(`Тема ${theme.name}, за ${q.price}. ${q.text}`, () => {
      if (state.phase === "READING" && questionToken === myToken) {
        state.phase = "BUZZING";
        startTimer(14, "timer-fill", () => {
          if (state.phase === "BUZZING" && questionToken === myToken) {
            state.phase = "SHOW_ANSWER";
            broadcast();
            speak(`Время вышло. Правильный ответ: ${state.current_q.answer}`, () => {
              if (state.phase === "SHOW_ANSWER" && questionToken === myToken) {
                setTimeout(() => {
                  if (questionToken === myToken) {
                    advanceAfterQuestion("Продолжаем игру. Выбирайте вопрос.");
                  }
                }, 2200);
              }
            });
          }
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
  } else if (action === "reveal_answer" && state.phase === "ANSWERING" && pid === state.buzzer_winner && !liveHostMode) {
    state.phase = "SHOW_ANSWER";
    state.votes = {};
    broadcast();
    speak(`Правильный ответ: ${state.current_q.answer}. Игроки голосуют.`);
  } else if (action === "judge" && state.phase === "SHOW_ANSWER" && state.buzzer_winner && !liveHostMode) {
    state.votes[pid] = Boolean(msg.correct);
    const totalPlayers = state.player_order.length;
    const votedCount = Object.keys(state.votes).length;

    if (votedCount < totalPlayers) {
      broadcast();
      return;
    }

    const yesCount = Object.values(state.votes).filter(Boolean).length;
    const noCount = votedCount - yesCount;
    resolveQuestionJudge(yesCount >= noCount);
  } else if (action === "ban_theme" && state.phase === "FINAL_BAN" && pid === state.active_player) {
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
  } else if (action === "judge_final" && state.phase === "FINAL_REVEAL" && state.reveal_pid && !liveHostMode) {
    state.votes[pid] = Boolean(msg.correct);
    const totalPlayers = state.player_order.length;
    const votedCount = Object.keys(state.votes).length;

    if (votedCount < totalPlayers) {
      broadcast();
      return;
    }

    const yesCount = Object.values(state.votes).filter(Boolean).length;
    const noCount = votedCount - yesCount;
    resolveFinalJudge(yesCount >= noCount);
  }
}
function kickPlayer(pid) {
  if (!state.players[pid]) return;
  const kickedName = state.players[pid].name;
  delete state.players[pid];
  state.player_order = state.player_order.filter(id => id !== pid);

  if (state.active_player === pid) {
    state.active_player = state.player_order[0] || null;
  }
  if (state.buzzer_winner === pid) {
    state.buzzer_winner = null;
    if (state.phase === "ANSWERING") state.phase = "BUZZING";
  }
  if (!state.player_order.length && state.phase === "LOBBY") {
    document.getElementById("btn-start").disabled = true;
  }

  broadcast();
  speak(`Игрок ${kickedName} удалён из комнаты.`);
}

function resolveQuestionJudge(isCorrect) {
  const ansPid = state.buzzer_winner;
  if (!ansPid || !state.current_q) return;

  const myToken = questionToken;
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
        if (state.phase === "BUZZING" && questionToken === myToken) {
          state.phase = "SHOW_ANSWER";
          broadcast();
          speak(`Время вышло. Правильный ответ: ${state.current_q.answer}`, () => {
            if (state.phase === "SHOW_ANSWER" && questionToken === myToken) {
              setTimeout(() => {
                if (questionToken === myToken) {
                  advanceAfterQuestion("Идём дальше. Выбирайте вопрос.");
                }
              }, 2200);
            }
          });
        }
      });
      broadcast();
      speak(`Ответ не засчитан, ${pName}, минус ${price}. Кто ещё ответит?`);
    } else {
      advanceAfterQuestion(`Ответ не засчитан. Никто не угадал, переходим дальше.`);
    }
  }
}

function resolveFinalJudge(isCorrect) {
  if (state.phase !== "FINAL_REVEAL" || !state.reveal_pid) return;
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
    speak(`Ответ игрока ${nextP.name}: ${nextP.final_ans}.` + (liveHostMode ? "" : " Голосуем."));
  }
}

function advanceAfterQuestion(speechText) {
  clearTimer();
  questionToken += 1;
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
  speak(`Вскрываем ответы. Правильный ответ: ${state.final_question.answer}. Игрок ${firstP.name} написал: ${firstP.final_ans}.` + (liveHostMode ? "" : " Голосуем."));
}

function finishGame() {
  clearTimer();
  questionToken += 1;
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
  questionToken += 1;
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
  buildPackFromPool(document.getElementById("preset-select").value);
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

document.getElementById("btn-settings").onclick = () => {
  document.getElementById("settings-menu").classList.toggle("hidden");
};

document.getElementById("btn-live-host").onclick = (e) => {
  liveHostMode = !liveHostMode;
  e.target.textContent = liveHostMode ? "Живой ведущий: ВКЛ" : "Живой ведущий: ВЫКЛ";
  broadcast();
};

document.getElementById("lh-reveal").onclick = () => {
  if (state.current_q) {
    clearTimer();
    state.phase = "SHOW_ANSWER";
    broadcast();
    speak(`Правильный ответ: ${state.current_q.answer}`);
  }
};

document.getElementById("lh-yes").onclick = () => {
  if (state.buzzer_winner) resolveQuestionJudge(true);
};

document.getElementById("lh-no").onclick = () => {
  if (state.buzzer_winner) resolveQuestionJudge(false);
};

document.getElementById("lh-skip").onclick = () => {
  if (state.current_q) advanceAfterQuestion("Вопрос пропущен. Выбирайте следующий.");
};

document.getElementById("lh-f-yes").onclick = () => resolveFinalJudge(true);
document.getElementById("lh-f-no").onclick = () => resolveFinalJudge(false);

document.getElementById("btn-start").onclick = () => {
  if (!state.player_order.length || !pack.rounds.length) return;
  state.phase = "BOARD";
  const pName = state.players[state.active_player].name;
  broadcast();
  speak(`Начинаем игру. ${pName}, выбирайте тему и стоимость.`);
};

document.getElementById("btn-end-game").onclick = () => {
  if (state.phase !== "GAME_OVER") finishGame();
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
      row.innerHTML = `<div class="theme-cell">${t.name}</div>` +
        t.questions.map(q => `<div class="price-cell ${q.used ? 'used' : ''}">${q.price}</div>`).join("");
      el.appendChild(row);
    });
  } else if (activeScreen === "screen-question" && state.current_q) {
    const box = document.getElementById("screen-question");
    box.classList.toggle("buzz-open", state.phase === "BUZZING");
    document.getElementById("q-meta").textContent = `${state.current_q.theme} — ${state.current_q.price}`;
    document.getElementById("q-text").textContent = state.current_q.text;

    const imgEl = document.getElementById("q-image");
    if (state.current_q.image) {
      imgEl.src = state.current_q.image;
      imgEl.classList.remove("hidden");
    } else {
      imgEl.classList.add("hidden");
      imgEl.removeAttribute("src");
    }

    const ansEl = document.getElementById("q-answer");
    const showAns = state.phase === "SHOW_ANSWER";
    ansEl.classList.toggle("hidden", !showAns);
    const voted = Object.keys(state.votes).length;
    const total = state.player_order.length;
    ansEl.innerHTML = `Ответ: ${state.current_q.answer}` +
      (state.buzzer_winner && showAns && !liveHostMode ? `<div style="font-size:1rem; color:var(--subtext); margin-top:8px;">Проголосовало: ${voted} из ${total}</div>` : "");

    document.getElementById("live-host-controls").classList.toggle("hidden", !liveHostMode);
  } else if (activeScreen === "screen-final") {
    const themesEl = document.getElementById("final-themes-list");
    const qTextEl = document.getElementById("final-q-text");
    const timerBox = document.getElementById("final-timer-box");
    const revBox = document.getElementById("final-reveal-box");
    const fImgEl = document.getElementById("final-image");

    themesEl.classList.toggle("hidden", state.phase !== "FINAL_BAN");
    qTextEl.classList.toggle("hidden", !["FINAL_Q", "FINAL_REVEAL"].includes(state.phase));
    timerBox.classList.toggle("hidden", state.phase !== "FINAL_Q");
    revBox.classList.toggle("hidden", !["FINAL_REVEAL", "GAME_OVER"].includes(state.phase));
    document.getElementById("live-host-final-controls").classList.toggle("hidden", !(liveHostMode && state.phase === "FINAL_REVEAL"));

    const showFinalImg = state.final_question && state.final_question.image && ["FINAL_Q", "FINAL_REVEAL"].includes(state.phase);
    if (showFinalImg) {
      fImgEl.src = state.final_question.image;
      fImgEl.classList.remove("hidden");
    } else {
      fImgEl.classList.add("hidden");
      fImgEl.removeAttribute("src");
    }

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
      revBox.innerHTML = `Игрок <b>${p.name}</b>: «${p.final_ans}» (Ставка: ${p.bet})` +
        (!liveHostMode ? `<div style="font-size:1rem; color:var(--subtext); margin-top:8px;">Проголосовало: ${voted} из ${total}</div>` : "");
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
    pBar.innerHTML = `<div style="color:var(--subtext); align-self:center; font-size:1.05rem;">Ожидание подключения игроков...</div>`;
  } else {
    const canKick = state.phase === "LOBBY" || liveHostMode;
    pBar.innerHTML = state.player_order.map(pid => {
      const p = state.players[pid];
      const isAct = pid === state.active_player && ["BOARD", "FINAL_BAN"].includes(state.phase);
      const isAns = pid === state.buzzer_winner || pid === state.reveal_pid;
      const kickBtn = canKick ? `<button class="kick-btn" onclick="kickPlayer('${pid}')" title="Удалить игрока">×</button>` : "";
      return `<div class="player-card ${isAct ? 'active' : ''} ${isAns ? 'answering' : ''}">${kickBtn}<div class="player-name">${p.name}</div><div class="player-score">${p.score}</div></div>`;
    }).join("");
  }
}

initRoom();
