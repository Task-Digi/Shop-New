/**
 * Scan System Hub Logic
 * Handles real-time scanning, quantity updates, and PDF report generation.
 */

(function () {
    // Local state to track syncing status
    let isSyncing = false;
    let lastActivityTimer = null;

    // --- Utility Functions ---

    function resetInactivityTimer() {
        if (lastActivityTimer) clearTimeout(lastActivityTimer);
        lastActivityTimer = setTimeout(moveLatestToHistory, 30000); // 30 seconds
    }

    function moveLatestToHistory() {
        const latestTbody = document.getElementById('latestScanRow');
        const historyTbody = document.getElementById('scanHistory');
        const latestSection = document.getElementById('latestScanSection');

        if (latestTbody && latestTbody.children.length > 0) {
            const row = latestTbody.children[0];
            row.classList.remove('latest-scan-row');
            if (historyTbody) {
                historyTbody.prepend(row);
            }
            if (latestSection) {
                latestSection.style.display = 'none';
            }
        }
    }

    function setSyncStatus(status) {
        const dot = document.getElementById('syncDot');
        const text = document.getElementById('syncText');
        if (!dot || !text) return;

        switch (status) {
            case 'active':
                dot.style.background = '#22c55e'; // green
                text.textContent = 'Live Connected';
                break;
            case 'syncing':
                dot.style.background = '#eab308'; // yellow
                text.textContent = 'Syncing...';
                break;
            case 'error':
                dot.style.background = '#ef4444'; // red
                text.textContent = 'Offline';
                break;
        }
    }

    // --- Pusher Integration ---

    // Track which scan IDs were recently self-initiated (to skip echo-back events for those)
    const _selfInitiatedScanIds = new Set();

    function markSelfInitiated(scanId) {
        if (scanId) {
            _selfInitiatedScanIds.add(String(scanId));
            // Clear this scan from the set after 4s (enough time for Pusher round-trip)
            setTimeout(() => _selfInitiatedScanIds.delete(String(scanId)), 4000);
        }
    }

    function isSelfInitiated(data) {
        // For scan events without scan_id (new scan), check via a generic flag briefly
        if (!data || !data.scan_id) return false;
        return _selfInitiatedScanIds.has(String(data.scan_id));
    }

    // Mobile-specific: sync the displayed card with what the other device just did
    function mobileRefreshFromServer(data) {
        const orderId = (data && data.order_id) ? data.order_id : window.ScanConfig.orderId;

        // ── DELETE EVENT ──────────────────────────────────────────────────────
        // The deleted scan is gone — fetch the new latest from server
        if (data && data.delete_scan) {
            const deletedCard = document.getElementById('mobile-scan-' + data.scan_id);
            if (deletedCard) deletedCard.remove();

            fetch('/order-delivery/' + orderId + '/latest-scan')
                .then(r => r.json())
                .then(fresh => {
                    const list = document.getElementById('mobileHistoryList');
                    if (!list) return;
                    if (!fresh.success || !fresh.has_scan) {
                        list.innerHTML = '<div class="text-center text-muted mt-5" id="noScansPlaceholder"><p>No scans yet.</p><small>Scan an item to begin.</small></div>';
                        setSyncStatus('active');
                        return;
                    }
                    list.innerHTML = '';
                    addNewScanToUI(fresh);
                    setSyncStatus('active');
                })
                .catch(() => setSyncStatus('error'));
            return;
        }

        // ── SCAN / UPDATE EVENT ───────────────────────────────────────────────
        // We have full data from Pusher — use it directly (ZERO server round-trip)
        if (data && data.scan_id && data.ean_code) {
            const placeholder = document.getElementById('noScansPlaceholder');
            if (placeholder) placeholder.remove();

            const existingCard = document.getElementById('mobile-scan-' + data.scan_id);
            if (existingCard) {
                // Same scan already on screen — update values in-place
                updateUIRow(data);
            } else {
                // Different scan was on screen — replace with the just-touched scan
                const list = document.getElementById('mobileHistoryList');
                if (list) list.innerHTML = '';
                addNewScanToUI(data);
            }
            setSyncStatus('active');
            return;
        }

        // ── FALLBACK: fetch from server if data is incomplete ─────────────────
        fetch('/order-delivery/' + orderId + '/latest-scan')
            .then(r => r.json())
            .then(fresh => {
                if (!fresh.success) return;
                const list = document.getElementById('mobileHistoryList');
                if (!fresh.has_scan) {
                    if (list) list.innerHTML = '<div class="text-center text-muted mt-5"><p>No scans yet.</p><small>Scan an item to begin.</small></div>';
                    setSyncStatus('active');
                    return;
                }
                const placeholder = document.getElementById('noScansPlaceholder');
                if (placeholder) placeholder.remove();
                const existing = document.getElementById('mobile-scan-' + fresh.scan_id);
                if (existing) { updateUIRow(fresh); } else { if (list) list.innerHTML = ''; addNewScanToUI(fresh); }
                setSyncStatus('active');
            })
            .catch(() => setSyncStatus('error'));
    }

    if (window.Pusher && window.ScanConfig && window.ScanConfig.pusher) {
        Pusher.logToConsole = false;

        const pusher = new Pusher(window.ScanConfig.pusher.key, {
            cluster: window.ScanConfig.pusher.cluster
        });

        const channel = pusher.subscribe(window.ScanConfig.pusher.channel);

        channel.bind('scan-event', function (data) {
            console.log('Real-time update received:', data);

            // If action is reload_list, refresh page
            if (data.action === 'reload_list') {
                window.location.reload();
                return;
            }

            // MOBILE VIEW: sync card with what just happened
            if (window.ScanConfig.isMobileView) {
                if (isSelfInitiated(data)) {
                    // This event was triggered by OUR own action on this exact scan —
                    // the UI is already updated optimistically. Skip the echo.
                    setSyncStatus('active');
                    return;
                }
                // Remote event (from desktop or another device) → update mobile display
                mobileRefreshFromServer(data);
                return;
            }

            // DESKTOP VIEW: fine-grained DOM update
            updateUIRow(data);

            // Prepend new scan row if not already in DOM
            if (data.scan_id && !document.getElementById('scan-' + data.scan_id) && !data.delete_scan) {
                addNewScanToUI(data);
            }

            if (data.delete_scan) {
                removeScanFromUI(data.scan_id);
            }

            setSyncStatus('active');
        });

        pusher.connection.bind('connected', () => setSyncStatus('active'));
        pusher.connection.bind('disconnected', () => setSyncStatus('error'));
        setSyncStatus('syncing');
    }


    // --- Scanner Logic ---

    window.processScan = function () {
        const input = document.getElementById('eanInput');
        const ean = input.value.trim();
        if (!ean) return;

        // 1. INSTANT ACTION: Clear and focus immediately
        input.value = '';
        input.focus();

        resetInactivityTimer();
        setSyncStatus('syncing');

        // 2. OPTIMISTIC UI: Find existing product info to show a pending row
        const rowsWithEan = document.querySelectorAll(`[data-ean="${ean}"]`);
        let foundName = null;
        let foundOrdered = 0;
        let foundScanned = 0;

        rowsWithEan.forEach(row => {
            const name = row.querySelector('.fw-800, .item-name-minimal')?.textContent;
            if (name && name !== 'Scanning...' && !name.startsWith('Unknown')) {
                foundName = name;
            }
            const ord = parseInt(row.querySelector('.row-ordered-val')?.textContent);
            if (!isNaN(ord)) foundOrdered = ord;
            const sca = parseInt(row.querySelector('.row-scanned-val')?.textContent);
            if (!isNaN(sca)) foundScanned = sca;
        });

        const pendingId = 'pending-' + Date.now();
        let optimisticData = {
            scan_id: pendingId,
            ean_code: ean,
            product_name: foundName || 'Scanning...',
            product_id: '',
            ordered: foundOrdered || 0,
            scanned: foundScanned + 1,
            remaining: Math.max(0, foundOrdered - (foundScanned + 1)),
            units: 1,
            status: 'PENDING',
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            optimistic: true
        };

        if (foundName) {
            const diff = optimisticData.scanned - optimisticData.ordered;
            optimisticData.status = diff === 0 ? 'COMPLETE' : (diff > 0 ? 'OVER' : 'UNDER');
        }

        addNewScanToUI(optimisticData);

        // 3. BACKGROUND FETCH
        fetch(window.ScanConfig.routes.scan, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-TOKEN': window.ScanConfig.csrfToken
            },
            body: JSON.stringify({
                order_id: window.ScanConfig.orderId,
                ean_code: ean
            })
        })
            .then(res => res.json())
            .then(data => {
                if (data.success) {
                    // Mark this scan as self-initiated so mobile ignores the echo
                    markSelfInitiated(data.scan_id);
                    // This will either adopt the pending row or add a new one if needed
                    addNewScanToUI(data);
                    updateUIRow(data);
                } else {
                    // Remove pending row and show error
                    removeScanFromUI(pendingId);
                    Swal.fire({
                        icon: 'error',
                        title: 'Scan Error',
                        text: data.message || 'Error processing scan',
                        confirmButtonColor: '#2563eb'
                    });
                }
            })
            .catch(err => {
                console.error('Scan error:', err);
                removeScanFromUI(pendingId);
                setSyncStatus('error');
            })
            .finally(() => {
                setSyncStatus('active');
            });
    };

    let pendingChanges = {};
    let debounceTimers = {};

    window.updateUnits = function (scanId, change) {
        const row = document.getElementById('scan-' + scanId) || document.getElementById('mobile-scan-' + scanId);
        if (!row) return;

        // Mark as self-initiated so mobile Pusher echo for this scan is ignored
        markSelfInitiated(scanId);

        // OPTIMISTIC UPDATE: Calculate values immediately from DOM
        const ean = row.getAttribute('data-ean');
        const unitsElem = row.querySelector('.qty-val-minimal') || 
                         row.querySelector('.qty-input-' + scanId) ||
                         row.querySelector('.qty-input-minimal') ||
                         row.querySelector('#mobile-qty-input-' + scanId) ||
                         row.querySelector('.qty-val');
        
        const scannedElems = document.querySelectorAll('.row-scanned-val[data-ean="' + ean + '"]');
        const orderedElems = document.querySelectorAll('.row-ordered-val[data-ean="' + ean + '"]');
        const scannedElem = scannedElems[0];
        const orderedElem = orderedElems[0];

        if (unitsElem) {
            const currentUnits = parseInt(unitsElem.value || unitsElem.textContent) || 0;
            const newUnits = Math.max(0, currentUnits + change);
            const actualChange = newUnits - currentUnits;

            // Update units display immediately (optimistic)
            if (unitsElem.tagName === 'INPUT') {
                unitsElem.value = newUnits;
            } else {
                unitsElem.textContent = newUnits;
            }

            // Update totals if elements exist
            if (scannedElem && orderedElem) {
                const currentScanned = parseInt(scannedElem.textContent) || 0;
                const ordered = parseInt(orderedElem.textContent) || 0;
                const newScanned = currentScanned + actualChange;
                const newRemaining = Math.max(0, ordered - newScanned);
                const diff = newScanned - ordered;
                const status = diff === 0 ? 'COMPLETE' : (diff > 0 ? 'OVER' : 'UNDER');

                updateUIRow({
                    ean_code: ean,
                    scan_id: scanId,
                    units: newUnits,
                    scanned: newScanned,
                    ordered: ordered,
                    remaining: newRemaining,
                    status: status,
                    optimistic: true
                });
            }
        }

        // Aggregate changes
        if (!pendingChanges[scanId]) {
            pendingChanges[scanId] = 0;
        }
        pendingChanges[scanId] += change;

        setSyncStatus('syncing');

        const aggregatedChange = pendingChanges[scanId];
        pendingChanges[scanId] = 0; // reset

        if (aggregatedChange === 0) {
            setSyncStatus('active');
            return;
        }

        fetch(window.ScanConfig.routes.update, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-TOKEN': window.ScanConfig.csrfToken
            },
            body: JSON.stringify({
                scan_id: scanId,
                change: aggregatedChange
            })
        })
            .then(res => res.json())
            .then(data => {
                if (data.success) {
                    updateUIRow(data); // Final sync with server truth
                } else if (data.message) {
                    Swal.fire('Error', data.message, 'error');
                }
            })
            .catch(err => {
                console.error('Update units error:', err);
                setSyncStatus('error');
            })
            .finally(() => setSyncStatus('active'));
    };

    window.updateUnitsExact = function (scanId, val) {
        if (!window.ScanConfig.routes.updateExact) {
            console.error('UpdateExact route missing');
            return;
        }

        const row = document.getElementById('scan-' + scanId) || document.getElementById('mobile-scan-' + scanId);
        if (!row) return;

        // Mark as self-initiated so mobile Pusher echo for this scan is ignored
        markSelfInitiated(scanId);

        // OPTIMISTIC UPDATE
        const ean = row.getAttribute('data-ean');
        const unitsElem = row.querySelector('.qty-val-minimal') || 
                         row.querySelector('.qty-input-' + scanId) ||
                         row.querySelector('.qty-input-minimal') ||
                         row.querySelector('#mobile-qty-input-' + scanId) ||
                         row.querySelector('.qty-val');
        
        const scannedElems = document.querySelectorAll('.row-scanned-val[data-ean="' + ean + '"]');
        const orderedElems = document.querySelectorAll('.row-ordered-val[data-ean="' + ean + '"]');
        const scannedElem = scannedElems[0];
        const orderedElem = orderedElems[0];

        if (unitsElem) {
            const newUnits = parseInt(val) || 0;
            const currentUnits = parseInt(unitsElem.value || unitsElem.textContent) || 0;
            const actualChange = newUnits - currentUnits;

            // Update display
            if (unitsElem.tagName === 'INPUT') {
                unitsElem.value = newUnits;
            } else {
                unitsElem.textContent = newUnits;
            }

            if (scannedElem && orderedElem) {
                const currentScanned = parseInt(scannedElem.textContent) || 0;
                const ordered = parseInt(orderedElem.textContent) || 0;
                const newScanned = currentScanned + actualChange;
                const newRemaining = Math.max(0, ordered - newScanned);
                const diff = newScanned - ordered;
                const status = diff === 0 ? 'COMPLETE' : (diff > 0 ? 'OVER' : 'UNDER');

                updateUIRow({
                    ean_code: ean,
                    scan_id: scanId,
                    units: newUnits,
                    scanned: newScanned,
                    ordered: ordered,
                    remaining: newRemaining,
                    status: status,
                    optimistic: true
                });
            }
        }

        setSyncStatus('syncing');
        fetch(window.ScanConfig.routes.updateExact, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-TOKEN': window.ScanConfig.csrfToken
            },
            body: JSON.stringify({
                scan_id: scanId,
                units: val
            })
        })
            .then(res => res.json())
            .then(data => {
                if (data.success) {
                    updateUIRow(data); // Final sync
                } else if (data.message) {
                    Swal.fire('Error', data.message, 'error');
                }
            })
            .catch(err => {
                console.error('Update exact units error:', err);
                setSyncStatus('error');
            })
            .finally(() => setSyncStatus('active'));
    };

    window.deleteScan = function (scanId) {
        // Mark as self-initiated so mobile Pusher echo is ignored
        markSelfInitiated(scanId);

        Swal.fire({
            title: 'Delete Scan Entry?',
            text: "Are you sure you want to delete this scan entry?",
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#ef4444',
            cancelButtonColor: '#64748b',
            confirmButtonText: 'Yes, delete it!'
        }).then((result) => {
            if (result.isConfirmed) {
                // OPTIMISTIC DELETE UI: removing the row immediately
                const row = document.getElementById('scan-' + scanId) || document.getElementById('mobile-scan-' + scanId);
                let ean = '';
                let units = 0;
                if (row) {
                    ean = row.getAttribute('data-ean');
                    const unitsElem = row.querySelector('.qty-val-minimal') || 
                                     row.querySelector('.qty-input-' + scanId) ||
                                     row.querySelector('.qty-input-minimal') ||
                                     row.querySelector('#mobile-qty-input-' + scanId);
                    if (unitsElem) units = parseInt(unitsElem.value || unitsElem.textContent) || 0;

                    // Optimistic update of totals before server responds
                    const scannedElems = document.querySelectorAll('.row-scanned-val[data-ean="' + ean + '"]');
                    const orderedElems = document.querySelectorAll('.row-ordered-val[data-ean="' + ean + '"]');
                    const scannedElem = scannedElems[0];
                    const orderedElem = orderedElems[0];
                    
                    if (scannedElem && orderedElem) {
                        const currentScanned = parseInt(scannedElem.textContent) || 0;
                        const ordered = parseInt(orderedElem.textContent) || 0;
                        const newScanned = Math.max(0, currentScanned - units);
                        const newRemaining = Math.max(0, ordered - newScanned);
                        const diff = newScanned - ordered;
                        const status = diff === 0 ? 'COMPLETE' : (diff > 0 ? 'OVER' : 'UNDER');

                        // Fake a data object for updateUIRow to update totals
                        updateUIRow({
                            ean_code: ean,
                            scanned: newScanned,
                            ordered: ordered,
                            remaining: newRemaining,
                            status: status,
                            optimistic: true
                        });
                    }
                }

                removeScanFromUI(scanId);

                // Centered success message — appears instantly, no modal conflict
                Swal.fire({
                    position: 'center',
                    icon: 'success',
                    title: 'Deleted!',
                    html: '<span style="font-size:1rem;color:#64748b;">The scan entry has been removed.</span>',
                    showConfirmButton: false,
                    timer: 1800,
                    timerProgressBar: true,
                    customClass: {
                        popup: 'swal-delete-success-popup',
                        title: 'swal-delete-success-title',
                        icon: 'swal-delete-success-icon'
                    },
                    didOpen: (popup) => {
                        popup.style.borderRadius = '20px';
                        popup.style.padding = '30px 40px';
                        popup.style.boxShadow = '0 20px 60px rgba(0,0,0,0.15)';
                        const title = popup.querySelector('.swal2-title');
                        if (title) { title.style.fontSize = '1.6rem'; title.style.fontWeight = '800'; title.style.color = '#1e293b'; }
                        const icon = popup.querySelector('.swal2-icon');
                        if (icon) { icon.style.borderColor = '#22c55e'; icon.style.color = '#22c55e'; }
                    }
                });

                setSyncStatus('syncing');
                fetch(window.ScanConfig.routes.delete, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-CSRF-TOKEN': window.ScanConfig.csrfToken
                    },
                    body: JSON.stringify({
                        scan_id: scanId
                    })
                })
                    .then(res => res.json())
                    .then(data => {
                        if (data.success) {
                            updateUIRow(data); // Final sync with server truth
                        }
                    })
                    .catch(err => console.error('Delete scan error:', err))
                    .finally(() => setSyncStatus('active'));
            }
        });
    };

    window.matchOrderScans = function (scanId) {
        if (!window.ScanConfig.routes.matchOrder) {
            console.error('MatchOrder route missing');
            return;
        }

        const row = document.getElementById('scan-' + scanId) || document.getElementById('mobile-scan-' + scanId);
        if (!row) return;

        // Mark as self-initiated so mobile Pusher echo is ignored
        markSelfInitiated(scanId);

        setSyncStatus('syncing');
        fetch(window.ScanConfig.routes.matchOrder, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-TOKEN': window.ScanConfig.csrfToken
            },
            body: JSON.stringify({
                scan_id: scanId
            })
        })
            .then(res => res.json())
            .then(data => {
                if (data.success) {
                    updateUIRow(data); // Final sync
                } else if (data.message) {
                    Swal.fire('Error', data.message, 'error');
                }
            })
            .catch(err => {
                console.error('Match error:', err);
                setSyncStatus('error');
            })
            .finally(() => setSyncStatus('active'));
    };

    // --- UI Helpers ---

    function updateUIRow(data) {
        if (!data.ean_code) return;

        // Update Scan-specific elements if scan_id is provided
        if (data.scan_id) {
            // Find instances of this scan row
            const desktopRows = document.querySelectorAll('tr.scan-row-' + data.scan_id);
            const mobileRows = document.querySelectorAll('div.scan-row-' + data.scan_id);
            const mobileQtyVals = document.querySelectorAll(
                '.mobile-qty-val-' + data.scan_id + ', ' +
                '#mobile-qty-display-' + data.scan_id + ', ' +
                '#mobile-qty-val-' + data.scan_id + ', ' +
                '#mq-' + data.scan_id
            );
            const qtyInputs = document.querySelectorAll(
                '.qty-input-' + data.scan_id + ', ' +
                '#mobile-qty-input-' + data.scan_id
            );

            desktopRows.forEach(row => {
                const qtyBadge = row.querySelector('.col-qty .units-val, .col-qty .badge');
                if (qtyBadge && data.units !== undefined) {
                    qtyBadge.textContent = data.units;
                }

                // MOVE TO TOP: If it's not already in the latestScanRow, move it there
                const latestTbody = document.getElementById('latestScanRow');
                const historyTbody = document.getElementById('scanHistory');
                const latestSection = document.getElementById('latestScanSection');

                if (latestTbody && !latestTbody.contains(row)) {
                    if (latestSection) latestSection.style.display = 'block';

                    // Move current latest to history
                    if (latestTbody.children.length > 0) {
                        const currentLatest = latestTbody.children[0];
                        currentLatest.classList.remove('latest-scan-row');
                        if (historyTbody) historyTbody.prepend(currentLatest);
                    }

                    // Move this row to latest
                    document.querySelectorAll('.latest-scan-row').forEach(r => r.classList.remove('latest-scan-row'));
                    row.classList.add('latest-scan-row');
                    latestTbody.prepend(row);

                    row.style.animation = 'none';
                    row.offsetHeight;
                    row.style.animation = 'slideIn 0.5s ease-out';
                }

                // CLEANUP: Remove pending/optimistic styles
                row.classList.remove('opacity-50');
                const actions = row.querySelector('.col-action').querySelectorAll('.invisible');
                actions.forEach(a => a.classList.remove('invisible'));
            });

            // Handle Mobile list rows separately
            mobileRows.forEach(row => {
                const mobileList = document.getElementById('mobileHistoryList');
                if (mobileList && mobileList.firstChild !== row && mobileList.contains(row)) {
                    mobileList.prepend(row);
                }
            });

            qtyInputs.forEach(input => {
                if (data.units !== undefined) input.value = data.units;
            });

            mobileQtyVals.forEach(el => {
                if (data.units !== undefined) el.textContent = data.units;

                // For mobile items that aren't the same as scanRows (different structure)
                const mobileItem = el.closest('.history-item-minimal');
                const mobileList = document.getElementById('mobileHistoryList');
                if (mobileItem && mobileList && mobileList.firstChild !== mobileItem) {
                    mobileList.prepend(mobileItem);
                    mobileItem.style.animation = 'none';
                    mobileItem.offsetHeight;
                    mobileItem.style.animation = 'slideIn 0.5s ease-out';
                }

                // CLEANUP MOBILE: Remove pending/optimistic styles
                if (mobileItem) {
                    mobileItem.classList.remove('opacity-50');
                    const mobActions = mobileItem.querySelector('.qty-pill-minimal.invisible');
                    if (mobActions) mobActions.classList.remove('invisible');
                }
            });
        }

        // Update all elements with the corresponding data-ean or class (Totals)
        const scannedElems = document.querySelectorAll('.row-scanned-val[data-ean="' + data.ean_code + '"]');
        scannedElems.forEach(el => el.textContent = data.scanned);

        const orderedElems = document.querySelectorAll('.row-ordered-val[data-ean="' + data.ean_code + '"]');
        orderedElems.forEach(el => el.textContent = data.ordered);

        const remainingElems = document.querySelectorAll('.row-remaining-val[data-ean="' + data.ean_code + '"]');
        remainingElems.forEach(el => {
            el.textContent = data.remaining;
            el.style.color = data.remaining > 0 ? '#2563eb' : '#64748b';
        });

        const rows = document.querySelectorAll('tr[data-ean="' + data.ean_code + '"], .history-item-minimal[data-ean="' + data.ean_code + '"]');
        rows.forEach(row => {
            // Update name if it was generic
            const nameEl = row.querySelector('.fw-800, .item-name-minimal');
            if (nameEl && (nameEl.textContent === 'Scanning...' || nameEl.textContent.startsWith('Unknown')) && data.product_name && !data.optimistic) {
                nameEl.textContent = data.product_name;
            }

            const badge = row.querySelector('.status-badge-modern, .status-badge-mobile');
            if (badge) {
                badge.textContent = data.status;
                const color = data.status === 'COMPLETE' ? '#22c55e' : (data.status === 'OVER' ? '#ef4444' : '#2563eb');
                if (badge.classList.contains('status-badge-modern')) {
                    badge.style.background = color;
                } else {
                    badge.style.color = color;
                    badge.style.background = color + '15';
                }
            }
            row.setAttribute('data-error-status', data.status === 'COMPLETE' ? 'ok' : 'error');
        });

        const progressBar = document.querySelector('.progress-bar');
        if (progressBar && data.progress_percent !== undefined) {
            progressBar.style.width = data.progress_percent + '%';
            progressBar.setAttribute('aria-valuenow', data.progress_percent);
            progressBar.textContent = data.progress_percent + '%';
        }

        resetInactivityTimer();
    }

    function addNewScanToUI(data) {
        if (!data.scan_id) return;

        const historyTable = document.getElementById('scanHistory');
        const latestScanRow = document.getElementById('latestScanRow');
        const latestSection = document.getElementById('latestScanSection');
        const mobileList = document.getElementById('mobileHistoryList');

        // Prevent Duplicate Rows for the same Scan ID (e.g. from both Pusher and Fetch)
        if (document.getElementById('scan-' + data.scan_id) || document.getElementById('mobile-scan-' + data.scan_id)) {
            updateUIRow(data); // Just update if already exists
            return;
        }

        if (latestSection) latestSection.style.display = 'block';
        resetInactivityTimer();

        // Remove Pending/Optimistic Rows for this EAN when real data arrives
        if (!data.optimistic) {
            const pendingRows = document.querySelectorAll(`.history-row.opacity-50[data-ean="${data.ean_code}"]`);
            pendingRows.forEach(p => p.remove());
            
            const pendingMobiles = document.querySelectorAll(`.history-item-minimal.opacity-50[data-ean="${data.ean_code}"]`);
            pendingMobiles.forEach(p => p.remove());
        }

        const isPending = String(data.scan_id).startsWith('pending-');

        // 1. If there's already a scan in the "Latest" row, move it to history
        if (latestScanRow && latestScanRow.children.length > 0) {
            const oldLatest = latestScanRow.children[0];
            oldLatest.classList.remove('latest-scan-row');
            if (historyTable) {
                historyTable.prepend(oldLatest);
            }
        }

        // 2. Prepare the new row HTML (Desktop)
        const statusColor = data.status === 'COMPLETE' ? '#22c55e' : (data.status === 'OVER' ? '#ef4444' : (data.status === 'PENDING' ? '#94a3b8' : '#2563eb'));
        const rowHtml = `
            <tr id="scan-${data.scan_id}" class="history-row latest-scan-row scan-row-${data.scan_id} ${isPending ? 'opacity-50' : ''}" data-ean="${data.ean_code}" data-error-status="${data.status === 'COMPLETE' ? 'ok' : 'error'}">
                <td class="text-muted fw-600 col-time" style="font-size: 0.8rem;">${data.timestamp || '--:--'}</td>
                <td class="col-product">
                    <div class="fw-800 text-dark">${data.product_name}</div>
                    <div class="text-muted" style="font-size: 0.75rem;">
                        EAN: <span class="selectable-ean">${data.ean_code}</span>
                        ${data.product_id ? ' / VareNr.: ' + data.product_id : ''}
                    </div>
                    ${(data.ean_missing || (data.product_id && data.ean_code && String(data.ean_code) == String(data.product_id))) ? `
                    <div class="ean-missing-wrapper">
                        <div class="ean-missing-tag">
                            &#9888; EAN MISSING &ndash; Using VareNR
                        </div>
                        <button class="btn-add-ean" onclick="addEanCode('${data.product_id}', '${data.product_name.replace(/'/g, "\\'")}')">
                            + ADD EAN
                        </button>
                    </div>
                    ` : ''}
                </td>
                <td class="row-ordered-val col-ordered fw-600 text-secondary" data-ean="${data.ean_code}">${data.ordered}</td>
                <td class="row-scanned-val col-scanned fw-700 text-dark" data-ean="${data.ean_code}">${data.scanned}</td>
                <td class="row-remaining-val col-rest fw-700 text-success" data-ean="${data.ean_code}">${data.remaining}</td>
                <td class="col-qty">
                    <span class="badge bg-light text-secondary border-0 fw-700 p-1 units-val" style="font-size: 0.75rem;">${data.units || 1}</span>
                </td>
                <td class="col-status">
                    <span class="status-badge-modern" style="background: ${statusColor}; color: white; padding: 2px 8px; border-radius: 4px; font-size: 0.75rem; font-weight: 800;">
                        ${data.status}
                    </span>
                </td>
                <td class="col-action">
                    <div class="d-flex justify-content-center gap-1 ${isPending ? 'invisible' : ''}">
                        <div class="qty-pill">
                            <button class="qty-btn" onclick="updateUnits(${data.scan_id}, -1)">-</button>
                            <input type="number" class="qty-input qty-input-${data.scan_id}" id="qty-input-${data.scan_id}" value="${data.units || 1}" onchange="updateUnitsExact(${data.scan_id}, this.value)" style="width: 30px; height: 18px; text-align: center; border: none; font-weight: 700;">
                            <button class="qty-btn text-success" onclick="updateUnits(${data.scan_id}, 1)">+</button>
                        </div>
                        <button class="btn btn-link text-danger p-0" onclick="deleteScan(${data.scan_id})">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6" /></svg>
                        </button>
                    </div>
                </td>
            </tr>
        `;

        if (latestScanRow) {
            latestScanRow.innerHTML = rowHtml;
        }

        // 3. Mobile list handling
        if (mobileList) {
            // Remove latest class from existing mobile items
            document.querySelectorAll('#mobileHistoryList .latest-scan-row').forEach(el => el.classList.remove('latest-scan-row'));
            const mobileHtml = `
                <div class="history-item-minimal scan-row-${data.scan_id} latest-scan-row ${isPending ? 'opacity-50' : ''}" id="mobile-scan-${data.scan_id}" data-scan-status="scanned" data-error-status="${data.status === 'COMPLETE' ? 'ok' : 'error'}" data-ean="${data.ean_code}">
                    <div class="item-data" style="width: 100%;">
                        <div class="d-flex justify-content-end align-items-start w-100 mb-1">
                            <span class="status-badge-mobile" style="color: white; background: ${statusColor}; font-size: 0.7rem;">${data.status}</span>
                        </div>

                        <div class="text-center mb-2">
                            <div style="font-size: 1.1rem; justify-content: center;" class="fw-800 item-name-minimal d-flex align-items-center flex-wrap gap-1">
                                ${data.product_name}
                                ${data.order_id2 ? `<span class="badge bg-light text-secondary border" style="font-size: 0.65rem;" title="Original Order List">${data.order_id2}</span>` : ''}
                            </div>
                            <div class="item-meta-minimal mt-1">
                                EAN: ${data.ean_code} ${data.product_id ? ' / VareNr.: ' + data.product_id : ''}
                            </div>
                            ${(data.ean_missing || (data.product_id && data.ean_code && String(data.ean_code) == String(data.product_id))) ? `
                            <div style="display:flex; align-items:center; justify-content:center; gap:6px; background:#fff7ed; border:2px solid #fed7aa; border-radius:8px; padding:5px 10px; margin-top:6px; font-size:0.75rem; font-weight:700; color:#c2410c;">
                                &#9888; EAN Code MISSING &ndash; Found Varenummer
                            </div>
                            ` : ''}
                        </div>

                        <div class="metrics-grid mb-3">
                            <div class="metric-box">
                                <span class="metric-label">Ordered</span>
                                <span class="metric-val row-ordered-val" data-ean="${data.ean_code}">${data.ordered}</span>
                            </div>
                            <div class="metric-box">
                                <span class="metric-label">Scanned</span>
                                <span class="metric-val row-scanned-val" data-ean="${data.ean_code}">${data.scanned}</span>
                            </div>
                            <div class="metric-box">
                                <span class="metric-label">Rest</span>
                                <span class="metric-val remaining row-remaining-val" data-ean="${data.ean_code}">${data.remaining}</span>
                            </div>
                            <div class="metric-box">
                                <span class="metric-label">#</span>
                                <span class="metric-val qty-val-minimal" id="mobile-qty-display-${data.scan_id}">${data.units || 1}</span>
                            </div>
                        </div>

                        <div class="d-flex justify-content-center align-items-center gap-4 ${isPending ? 'invisible' : ''}">
                            <button type="button" class="qty-btn-minimal fw-800" style="color: #2563eb; background: #eff6ff; border-radius: 8px; font-size: 1rem; padding: 0 10px;" onclick="matchOrderScans(${data.scan_id})">#OK</button>
                            <div class="qty-pill-minimal">
                                <button type="button" class="qty-btn-minimal" onclick="updateUnits(${data.scan_id}, -1)">−</button>
                                <span class="qty-val-minimal" id="mobile-qty-val-${data.scan_id}" style="display: none;">${data.units || 1}</span>
                                <input type="number" inputmode="numeric" class="qty-input-minimal" id="mobile-qty-input-${data.scan_id}" value="${data.units || 1}" onchange="updateUnitsExact(${data.scan_id}, this.value)" style="width: 50px; text-align: center; font-weight: 800; font-size: 1.2rem; border: none; background: transparent; padding: 0; margin: 0 5px; color: #1e293b; outline: none; -moz-appearance: textfield;">
                                <button type="button" class="qty-btn-minimal text-success" onclick="updateUnits(${data.scan_id}, 1)">+</button>
                            </div>
                            <button class="btn-delete-action shadow-sm" onclick="deleteScan(${data.scan_id})">
                                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                    <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6" />
                                </svg>
                            </button>
                        </div>
                    </div>
                </div>
            `;
            mobileList.insertAdjacentHTML('afterbegin', mobileHtml);
        }
    }

    function removeScanFromUI(scanId) {
        const row = document.getElementById('scan-' + scanId);
        if (row) row.remove();

        const mobileItem = document.getElementById('mobile-scan-' + scanId);
        if (mobileItem) mobileItem.remove();

        // After removing, check if latestScanRow is empty
        const latestTbody = document.getElementById('latestScanRow');
        const historyTbody = document.getElementById('scanHistory');
        const latestSection = document.getElementById('latestScanSection');

        if (latestTbody && latestTbody.children.length === 0) {
            if (historyTbody && historyTbody.children.length > 0) {
                // Promote the first history item to latest
                const firstHistory = historyTbody.children[0];
                firstHistory.classList.add('latest-scan-row');
                latestTbody.appendChild(firstHistory);
            } else if (latestSection) {
                // No more scans at all
                latestSection.style.display = 'none';
            }
        }
        resetInactivityTimer();
    }

    // --- Filtering ---

    window.applyFilter = function (filter) {
        const links = document.querySelectorAll('.filter-link');
        links.forEach(l => {
            if (l.getAttribute('data-filter') === filter) {
                l.classList.add('active');
                l.classList.replace('text-secondary', 'text-primary');
            } else {
                l.classList.remove('active');
                l.classList.replace('text-primary', 'text-secondary');
            }
        });

        const rows = document.querySelectorAll('.history-row, .history-item-minimal');
        rows.forEach(row => {
            const status = row.getAttribute('data-error-status');
            const type = row.getAttribute('data-scan-status');

            if (filter === 'scanned' && type === 'scanned') {
                row.style.display = '';
            } else if (filter === 'order') {
                row.style.display = '';
            } else if (filter === 'error' && status === 'error') {
                row.style.display = '';
            } else {
                row.style.display = 'none';
            }
        });
    };

    // --- PDF / Print Logic ---

    window.downloadPDF = function () {
        if (typeof html2pdf === 'undefined') {
            Swal.fire({
                icon: 'error',
                title: 'Library Missing',
                text: 'PDF library not loaded yet. Please wait or refresh.',
                confirmButtonColor: '#2563eb'
            });
            return;
        }

        const printArea = document.getElementById('print-area');
        if (!printArea) return;

        setSyncStatus('syncing');

        // Capture data from the UI to build the report
        const orderId = window.ScanConfig.orderId;
        const date = new Date().toLocaleDateString('no-NO');
        const staff = document.getElementById('staffName')?.value || 'Guest';

        // Build the HTML for the PDF
        let tableRows = '';
        const latestRows = document.querySelectorAll('#latestScanRow tr');
        const historyRows = document.querySelectorAll('#scanHistory tr:not(.opacity-75)'); // Scanned items
        const missingRows = document.querySelectorAll('#scanHistory tr.opacity-75'); // Ordered but not scanned

        const allRows = [...latestRows, ...historyRows, ...missingRows];

        allRows.forEach(row => {
            // Skip "No scans registered yet." row
            if (row.querySelector('td') && row.querySelector('td').getAttribute('colspan') === '8') {
                return;
            }

            const name = row.querySelector('.col-product .fw-800')?.textContent || 'Unknown';
            const ean = row.querySelector('.selectable-ean')?.textContent || '';
            const ordered = row.querySelector('.col-ordered')?.textContent || '0';
            const scanned = row.querySelector('.col-scanned')?.textContent || '0';
            const rest = row.querySelector('.col-rest')?.textContent || '0';
            const statusNode = row.querySelector('.status-badge-modern');
            const status = statusNode ? statusNode.textContent.trim() : '';

            tableRows += `
                <tr>
                    <td style="padding: 8px; border-bottom: 1px solid #eee;">${name}<br><small>${ean}</small></td>
                    <td style="padding: 8px; border-bottom: 1px solid #eee; text-align: center;">${ordered}</td>
                    <td style="padding: 8px; border-bottom: 1px solid #eee; text-align: center;">${scanned}</td>
                    <td style="padding: 8px; border-bottom: 1px solid #eee; text-align: center;">${rest}</td>
                    <td style="padding: 8px; border-bottom: 1px solid #eee; text-align: center; font-weight: bold;">${status}</td>
                </tr>
            `;
        });

        const reportHTML = `
            <div style="font-family: Arial, sans-serif; padding: 40px; color: #333;">
                <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 30px; border-bottom: 2px solid #333; padding-bottom: 10px;">
                    <div>
                        <h1 style="margin: 0; font-size: 24px; text-transform: uppercase;">Reception Report</h1>
                        <p style="margin: 5px 0; color: #666;">Order ID: <strong>#${orderId}</strong></p>
                    </div>
                    <div style="text-align: right;">
                        <p style="margin: 0;">Date: ${date}</p>
                        <p style="margin: 5px 0;">Staff: ${staff}</p>
                    </div>
                </div>

                <table style="width: 100%; border-collapse: collapse; margin-top: 20px;">
                    <thead>
                        <tr style="background: #f8fafc; text-align: left;">
                            <th style="padding: 12px 8px; border-bottom: 2px solid #e2e8f0;">PRODUCT</th>
                            <th style="padding: 12px 8px; border-bottom: 2px solid #e2e8f0; text-align: center;">ORDERED</th>
                            <th style="padding: 12px 8px; border-bottom: 2px solid #e2e8f0; text-align: center;">SCANNED</th>
                            <th style="padding: 12px 8px; border-bottom: 2px solid #e2e8f0; text-align: center;">REST</th>
                            <th style="padding: 12px 8px; border-bottom: 2px solid #e2e8f0; text-align: center;">STATUS</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${tableRows}
                    </tbody>
                </table>

                <div style="margin-top: 40px; font-size: 12px; color: #94a3b8; text-align: center;">
                    Generated by Registry Reception Hub Logic
                </div>
            </div>
        `;

        printArea.innerHTML = reportHTML;
        printArea.style.display = 'block';

        const opt = {
            margin: 0.5,
            filename: `Reception_Report_Order_${orderId}.pdf`,
            image: { type: 'jpeg', quality: 0.98 },
            html2canvas: { scale: 2 },
            jsPDF: { unit: 'in', format: 'letter', orientation: 'portrait' }
        };

        html2pdf().from(printArea).set(opt).save()
            .then(() => {
                printArea.style.display = 'none';
                setSyncStatus('active');
            })
            .catch(err => {
                console.error('PDF generation error:', err);
                setSyncStatus('error');
            });
    };

    // --- EAN Update Logic ---
    window.addEanCode = function (productId, productName) {
        Swal.fire({
            title: 'Add EAN Code',
            html: `
                <div style="text-align: left; margin-bottom: 10px;">
                    <small class="text-muted">Product:</small><br>
                    <strong>${productName}</strong><br>
                    <small class="text-muted">Missing EAN for VareNummer: <strong>${productId}</strong></small>
                </div>
                <input type="text" id="swal-new-ean" class="swal2-input" placeholder="Scan or type new EAN" autocomplete="off">
            `,
            focusConfirm: false,
            showCancelButton: true,
            confirmButtonText: 'Save EAN',
            cancelButtonText: 'Cancel',
            confirmButtonColor: '#2563eb',
            didOpen: () => {
                const input = document.getElementById('swal-new-ean');
                if (input) {
                    input.focus();
                }
            },
            preConfirm: () => {
                const newEan = document.getElementById('swal-new-ean').value.trim();
                if (!newEan) {
                    Swal.showValidationMessage('Please enter an EAN code');
                    return false;
                }
                return newEan;
            }
        }).then((result) => {
            if (result.isConfirmed) {
                const newEan = result.value;
                setSyncStatus('syncing');

                fetch(window.ScanConfig.routes.updateEan, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-CSRF-TOKEN': window.ScanConfig.csrfToken
                    },
                    body: JSON.stringify({
                        product_id: productId,
                        new_ean: newEan
                    })
                })
                .then(res => res.json())
                .then(data => {
                    if (data.success) {
                        Swal.fire({
                            icon: 'success',
                            title: 'EAN Updated!',
                            text: 'The correct EAN has been saved for this product.',
                            timer: 1500,
                            showConfirmButton: false
                        }).then(() => {
                            // Reload to reflect new state
                            window.location.reload();
                        });
                    } else {
                        Swal.fire('Error', data.message || 'Failed to update EAN', 'error');
                    }
                })
                .catch(err => {
                    console.error('Update EAN error:', err);
                    Swal.fire('Error', 'Network error while updating EAN', 'error');
                })
                .finally(() => {
                    setSyncStatus('active');
                });
            }
        });
    };

    // --- Init ---
    document.addEventListener('DOMContentLoaded', () => {
        // Auto-focus on input if it exists
        const input = document.getElementById('eanInput');
        if (input) {
            input.focus();
            // Enter key listener
            input.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    window.processScan();
                }
            });
        }

        // Close order logic
        const closeBtn = document.getElementById('closeOrderBtn');
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                const staff = document.getElementById('staffName').value.trim();
                const note = document.getElementById('orderNote').value;
                const deliveryDate = document.getElementById('plannedDelivery').value;

                if (!staff) {
                    Swal.fire({
                        icon: 'error',
                        title: 'Missing Staff Name',
                        text: 'Staff name is required to archive session.',
                        confirmButtonColor: '#2563eb'
                    });
                    return;
                }

                // --- Validation for errors ---
                // "overs", "unders", "unknown scans" (all of these are caught by data-error-status="error")
                // Make sure to only look inside the relevant container to avoid duplicate counts,
                // but checking document is fine since we just need to know if > 0.
                const errorRows = document.querySelectorAll('.history-row[data-error-status="error"], .history-item-minimal[data-error-status="error"]');
                const cleanErrorRows = Array.from(errorRows).filter(row => row.style.display !== 'none'); // if any filtering happens, though they are always in DOM
                const hasErrors = errorRows.length > 0;
                
                const missingEanRows = document.querySelectorAll('.history-row[data-ean-missing="1"], .history-item-minimal[data-ean-missing="1"]');
                const hasMissingEan = missingEanRows.length > 0;

                if (hasErrors || hasMissingEan) {
                    Swal.fire({
                        position: 'center',
                        html: `
                            <div style="text-align:center; padding: 10px 0;">
                                <div style="width:72px;height:72px;background:#fee2e2;border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;">
                                    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                                </div>
                                <div style="font-size:1.5rem;font-weight:800;color:#1e293b;margin-bottom:10px;">Cannot Close Session</div>
                                <div style="font-size:0.95rem;color:#64748b;line-height:1.6;">Please fix all scanning errors<br><strong style="color:#ef4444;">Over / Under / Unknown Scan / Missing EAN</strong><br>before finishing the session.</div>
                            </div>
                        `,
                        showConfirmButton: true,
                        confirmButtonText: 'Got it',
                        confirmButtonColor: '#ef4444',
                        customClass: { popup: 'swal-custom-popup', confirmButton: 'swal-custom-btn' },
                        didOpen: (popup) => {
                            popup.style.borderRadius = '24px';
                            popup.style.padding = '30px 36px';
                            popup.style.boxShadow = '0 25px 60px rgba(239,68,68,0.15)';
                        }
                    });
                    return;
                }

                Swal.fire({
                    position: 'center',
                    html: `
                        <div style="text-align:center; padding: 10px 0;">
                            <div style="width:72px;height:72px;background:#eff6ff;border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;">
                                <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#2563eb" stroke-width="2.5"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
                            </div>
                            <div style="font-size:1.5rem;font-weight:800;color:#1e293b;margin-bottom:10px;">Archive Session?</div>
                            <div style="font-size:0.95rem;color:#64748b;line-height:1.6;">Are you sure you want to<br><strong style="color:#2563eb;">finish and archive</strong> this session?<br>This action cannot be undone.</div>
                        </div>
                    `,
                    showCancelButton: true,
                    confirmButtonText: 'Yes, finish it!',
                    cancelButtonText: 'Cancel',
                    confirmButtonColor: '#2563eb',
                    cancelButtonColor: '#94a3b8',
                    reverseButtons: true,
                    customClass: { popup: 'swal-custom-popup' },
                    didOpen: (popup) => {
                        popup.style.borderRadius = '24px';
                        popup.style.padding = '30px 36px';
                        popup.style.boxShadow = '0 25px 60px rgba(37,99,235,0.15)';
                    }
                }).then((result) => {
                    if (result.isConfirmed) {
                        setSyncStatus('syncing');
                        fetch(window.ScanConfig.routes.close, {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'X-CSRF-TOKEN': window.ScanConfig.csrfToken
                            },
                            body: JSON.stringify({
                                order_id: window.ScanConfig.orderId,
                                staff: staff,
                                note: note,
                                planned_delivery: deliveryDate
                            })
                        })
                            .then(res => res.json())
                            .then(data => {
                                if (data.success) {
                                    Swal.fire({
                                        position: 'center',
                                        html: `
                                            <div style="text-align:center; padding: 10px 0;">
                                                <div style="width:72px;height:72px;background:#dcfce7;border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;">
                                                    <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2.5"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
                                                </div>
                                                <div style="font-size:1.5rem;font-weight:800;color:#1e293b;margin-bottom:10px;">Session Archived!</div>
                                                <div style="font-size:0.95rem;color:#64748b;">Order session archived successfully.</div>
                                            </div>
                                        `,
                                        showConfirmButton: false,
                                        timer: 2200,
                                        timerProgressBar: true,
                                        customClass: { popup: 'swal-custom-popup' },
                                        didOpen: (popup) => {
                                            popup.style.borderRadius = '24px';
                                            popup.style.padding = '30px 36px';
                                            popup.style.boxShadow = '0 25px 60px rgba(34,197,94,0.15)';
                                        }
                                    }).then(() => {
                                        window.location.href = window.ScanConfig.routes.index || '/order-delivery';
                                    });
                                } else {
                                    Swal.fire({
                                        position: 'center',
                                        html: `
                                            <div style="text-align:center; padding: 10px 0;">
                                                <div style="width:72px;height:72px;background:#fee2e2;border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;">
                                                    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                                                </div>
                                                <div style="font-size:1.5rem;font-weight:800;color:#1e293b;margin-bottom:10px;">Cannot Close Session</div>
                                                <div style="font-size:0.95rem;color:#64748b;">${data.message || 'An error occurred while closing.'}</div>
                                            </div>
                                        `,
                                        confirmButtonText: 'OK',
                                        confirmButtonColor: '#ef4444',
                                        customClass: { popup: 'swal-custom-popup' },
                                        didOpen: (popup) => {
                                            popup.style.borderRadius = '24px';
                                            popup.style.padding = '30px 36px';
                                            popup.style.boxShadow = '0 25px 60px rgba(239,68,68,0.15)';
                                        }
                                    });
                                }
                            })
                            .catch(err => console.error('Close order error:', err))
                            .finally(() => setSyncStatus('active'));
                    }
                });
            });
        }

        // Initialize timer
        resetInactivityTimer();
    });

})();
