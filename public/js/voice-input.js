(function () {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  window.createFarmxVoiceInput = function ({ input, language }) {
    const mic = document.getElementById("ai-mic");
    const stop = document.getElementById("ai-voice-stop");
    const cancel = document.getElementById("ai-voice-cancel");
    const status = document.getElementById("ai-voice-status");
    const controls = document.querySelector(".ai-voice-controls");
    const form = document.getElementById("ai-form");
    form.insertAdjacentElement("afterend", controls);

    if (!SpeechRecognition) {
      mic.disabled = true;
      mic.title = "Voice input is not supported by this browser";
      status.textContent = "Voice input is not supported in this browser. Try Chrome or Edge.";
      return { cancel() {}, setLanguage() {} };
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.lang = language;
    let active = false;
    let cancelled = false;
    let originalText = "";

    function showActive(isActive) {
      active = isActive;
      mic.classList.toggle("listening", isActive);
      mic.setAttribute("aria-label", isActive ? "Listening" : "Start voice input");
      stop.hidden = !isActive;
      cancel.hidden = !isActive;
    }

    mic.addEventListener("click", () => {
      if (active) return;
      cancelled = false;
      originalText = input.value;
      recognition.lang = language;
      status.textContent = "Requesting microphone...";
      try {
        recognition.start();
      } catch (error) {
        status.textContent = error.name === "InvalidStateError"
          ? "Voice recognition is already running."
          : "Could not start the microphone. Please try again.";
      }
    });
    stop.addEventListener("click", () => {
      if (!active) return;
      status.textContent = "Finishing...";
      recognition.stop();
    });
    cancel.addEventListener("click", () => {
      cancelled = true;
      input.value = originalText;
      if (active) recognition.abort();
      showActive(false);
      status.textContent = "Voice input cancelled";
    });

    recognition.onstart = () => {
      showActive(true);
      status.textContent = "Listening... Speak now";
    };
    recognition.onresult = event => {
      let transcript = "";
      for (let index = 0; index < event.results.length; index++) {
        transcript += event.results[index][0].transcript;
      }
      input.value = [originalText, transcript].filter(Boolean).join(originalText ? " " : "");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      status.textContent = "Text recognized. You can edit it before sending.";
      input.focus();
    };
    recognition.onerror = event => {
      const errors = {
        "not-allowed": "Microphone permission denied. Allow microphone access in your browser settings.",
        "service-not-allowed": "Speech recognition service is not allowed by this browser.",
        "audio-capture": "No microphone was found. Connect a microphone and try again.",
        "no-speech": "No speech was detected. Tap the microphone to try again.",
        "network": "Speech recognition needs a network connection."
      };
      status.textContent = errors[event.error] || `Voice recognition error: ${event.error}.`;
      showActive(false);
    };
    recognition.onend = () => {
      showActive(false);
      if (cancelled) return;
      if (status.textContent === "Finishing...") {
        status.textContent = "Voice input stopped. You can edit the text before sending.";
      } else if (status.textContent === "Listening... Speak now") {
        status.textContent = "No speech was detected. Tap the microphone to try again.";
      }
    };

    return {
      cancel() {
        if (!active) return;
        cancelled = true;
        recognition.abort();
        showActive(false);
      },
      setLanguage(nextLanguage) {
        language = nextLanguage;
        if (!active) recognition.lang = language;
      }
    };
  };
})();
