(() => {
  const forms = {
    "01HM7WP8DCAMG7CYQPME9GDT3R": "https://freeagency.ai/lets-talk/",
    "01J06WGFEQAAR8E5AJA342D23K": "https://freeagency.ai/yelp-form/",
  };

  function addLink(container, href, label) {
    if (container.querySelector("[data-preview-integration]")) return;
    const link = document.createElement("a");
    link.dataset.previewIntegration = "";
    link.href = href;
    link.className = "display";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = label;
    container.style.display = "grid";
    container.style.placeItems = "center";
    container.append(link);
  }

  function load() {
    document.querySelectorAll("[data-tf-live]").forEach((element) => {
      const link = forms[element.dataset.tfLive];
      if (link) addLink(element, link, "Open the live form ↗");
    });
    document.querySelectorAll(".calendly-inline-widget[data-url]").forEach((element) => {
      const link = new URL(element.dataset.url);
      if (link.hostname !== "calendly.com") return;
      link.search = "";
      addLink(element, link.href, "Open the booking calendar ↗");
    });
  }

  window.tf = { load };
  load();
})();
