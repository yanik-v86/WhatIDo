(function () {
  try {
    if (localStorage.getItem('whatido:sidebar-rail') === '1') {
      document.documentElement.classList.add('sidebar-collapsed');
    }
  } catch (e) {}
})();
