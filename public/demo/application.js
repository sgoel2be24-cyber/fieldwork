document.getElementById('application').addEventListener('submit', event => {
  event.preventDefault();
  if (!event.target.reportValidity()) return;
  window.fieldworkTestSubmission = Object.fromEntries(new FormData(event.target));
  event.target.hidden = true;
  document.getElementById('confirmation').hidden = false;
  if (new URLSearchParams(location.search).has('no-confirmation')) {
    document.getElementById('confirmation').textContent = 'Request processed. This test intentionally omits a recognizable confirmation.';
  }
});
