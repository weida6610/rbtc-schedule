if (window.parent !== window) {
  for (const link of document.querySelectorAll('.guide-nav a[href^="#"]')) {
    link.addEventListener('click', () => {
      // Scroll the parent viewport after the iframe handles the fragment.
      const section = document.getElementById(link.hash.slice(1));
      if (section) requestAnimationFrame(() => section.scrollIntoView({ block: 'start' }));
    });
  }
}
