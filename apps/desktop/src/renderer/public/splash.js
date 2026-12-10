(function () {
  var fill = document.getElementById('fill');
  var percentLabel = document.getElementById('percent');
  var statusLabel = document.getElementById('status');
  window.__setSplashProgress = function (percent, label) {
    var value = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    fill.style.width = value + '%';
    percentLabel.textContent = value + '%';
    if (typeof label === 'string' && label.length > 0) {
      statusLabel.textContent = label;
    }
  };
})();
