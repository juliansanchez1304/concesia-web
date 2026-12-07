(function () {
  var GREETING =
    "Hola, soy el asistente virtual de Motor Aljarafe, un concesionario de demostración. Cuéntame qué tipo de coche buscas y te oriento. ¿Lo usarías sobre todo en ciudad o en carretera?";
  var FORM_URL = "https://formspree.io/f/xyejyqdj";

  var history = []; // solo mensajes reales de la conversación
  var busy = false;
  var leadSent = false;

  var root = document.createElement("div");
  root.className = "chat";
  root.innerHTML =
    '<button class="chat-fab" type="button" aria-expanded="false" aria-controls="chat-panel">' +
    '<span class="chat-fab-dot" aria-hidden="true"></span>Prueba el asistente</button>' +
    '<section class="chat-panel" id="chat-panel" role="dialog" aria-label="Asistente virtual de demostración" hidden>' +
    '<header class="chat-head"><div><strong>Asistente de Motor Aljarafe</strong>' +
    '<span>Demostración con datos de ejemplo</span></div>' +
    '<button class="chat-close" type="button" aria-label="Cerrar el chat">&times;</button></header>' +
    '<div class="chat-log" role="log" aria-live="polite"></div>' +
    '<form class="chat-form" autocomplete="off">' +
    '<input class="chat-input" type="text" maxlength="1000" placeholder="Escribe tu mensaje" aria-label="Tu mensaje" required>' +
    '<button class="chat-send" type="submit">Enviar</button></form>' +
    '<p class="chat-note">Asistente de inteligencia artificial. No compartas datos sensibles. ' +
    '<a href="privacidad.html">Privacidad</a></p></section>';
  document.body.appendChild(root);

  var fab = root.querySelector(".chat-fab");
  var panel = root.querySelector(".chat-panel");
  var log = root.querySelector(".chat-log");
  var form = root.querySelector(".chat-form");
  var input = root.querySelector(".chat-input");
  var send = root.querySelector(".chat-send");

  function add(role, text) {
    var el = document.createElement("div");
    el.className = "msg msg-" + role;
    el.textContent = text;
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }

  function open() {
    panel.hidden = false;
    fab.setAttribute("aria-expanded", "true");
    root.classList.add("is-open");
    if (!log.childElementCount) add("bot", GREETING);
    setTimeout(function () { input.focus(); }, 50);
  }
  function close() {
    panel.hidden = true;
    fab.setAttribute("aria-expanded", "false");
    root.classList.remove("is-open");
    fab.focus();
  }

  fab.addEventListener("click", function () { panel.hidden ? open() : close(); });
  root.querySelector(".chat-close").addEventListener("click", close);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !panel.hidden) close(); });
  document.querySelectorAll("[data-open-chat]").forEach(function (b) {
    b.addEventListener("click", function (e) { e.preventDefault(); open(); });
  });

  function sendLead(lead) {
    if (leadSent || !lead) return;
    leadSent = true;
    var mensaje = [
      "Interés: " + (lead.interes || "no indicado"),
      "Cuándo: " + (lead.cuando || "no indicado"),
      "Notas: " + (lead.notas || "—"),
      "(Lead recogido por el asistente de demostración)"
    ].join("\n");
    var data = {
      nombre: lead.nombre || "",
      email: lead.email || "",
      telefono: lead.telefono || "",
      mensaje: mensaje,
      _subject: "Nuevo interesado desde el asistente (demo)"
    };
    fetch(FORM_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(data)
    }).catch(function () {});
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (busy) return;
    var text = input.value.trim();
    if (!text) return;
    input.value = "";
    add("user", text);
    history.push({ role: "user", content: text });
    busy = true;
    send.disabled = true;
    var typing = add("bot", "Escribiendo…");
    typing.classList.add("is-typing");

    fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: history })
    })
      .then(function (r) {
        return r.json().then(function (j) { return { ok: r.ok, status: r.status, body: j }; });
      })
      .then(function (res) {
        typing.remove();
        if (!res.ok) {
          var msg =
            res.status === 429
              ? "Vas muy rápido, espera unos segundos y vuelve a escribirme."
              : "Ahora mismo no puedo responder. Inténtalo de nuevo en un momento." +
                (res.body && res.body.detail ? "\n\n[Diagnóstico: " + res.body.v + " · " + res.body.detail + "]" : "");
          add("bot", msg);
          history.pop();
          return;
        }
        add("bot", res.body.reply);
        history.push({ role: "assistant", content: res.body.reply });
        sendLead(res.body.lead);
      })
      .catch(function () {
        typing.remove();
        add("bot", "No he podido conectar. Revisa tu conexión e inténtalo otra vez.");
        history.pop();
      })
      .then(function () {
        busy = false;
        send.disabled = false;
        input.focus();
      });
  });
})();
