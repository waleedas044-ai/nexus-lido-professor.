(() => {
  "use strict";
  const tabs = document.querySelectorAll(".tab");
  const sections = ["photos", "replies", "security"];
  tabs.forEach((button) => button.addEventListener("click", () => {
    tabs.forEach((tab) => tab.classList.toggle("active", tab === button));
    sections.forEach((id) => {
      const section = document.getElementById(id);
      if (section) section.classList.toggle("hidden", id !== button.dataset.tab);
    });
  }));
})();