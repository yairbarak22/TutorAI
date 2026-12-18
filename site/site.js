// The info and download page (GitHub Pages). The study app itself runs only in TutorAI on the
// student's computer, so this page also cleans up what the old hosted app left in this browser.

// 1. The API key the old app saved for this origin. Course data in browser storage is left alone.
try {
  for (const k of ["tutorai.apiKey", "tutorai.apiKeyMode"]) {
    localStorage.removeItem(k);
    sessionStorage.removeItem(k);
  }
} catch {
  /* storage blocked: nothing was saved either */
}

// 2. The old app's offline copy. sw.js removes it too, for tabs that never load this page.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((regs) => regs.forEach((r) => r.unregister()))
    .catch(() => {});
}
if ("caches" in self) {
  caches
    .keys()
    .then((keys) => keys.forEach((k) => caches.delete(k)))
    .catch(() => {});
}

// 3. Language (Hebrew by default, English for browsers that prefer something else) and copy buttons.
const views = document.querySelectorAll("main[data-lang]");
const langButton = document.getElementById("lang");
const show = (lang) => {
  views.forEach((v) => (v.hidden = v.dataset.lang !== lang));
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "he" ? "rtl" : "ltr";
  langButton.textContent = lang === "he" ? "English" : "עברית";
};
show(/^he\b/i.test(navigator.language || "") ? "he" : "en");
langButton.addEventListener("click", () => show(document.documentElement.lang === "he" ? "en" : "he"));

document.querySelectorAll("[data-copy]").forEach((button) => {
  const label = button.textContent;
  button.addEventListener("click", async () => {
    const text = button.parentElement.querySelector("code").textContent;
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = document.documentElement.lang === "he" ? "הועתק" : "Copied";
      setTimeout(() => (button.textContent = label), 1500);
    } catch {
      /* no clipboard: the text is on the screen to select */
    }
  });
});
