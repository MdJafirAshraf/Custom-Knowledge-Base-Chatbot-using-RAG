$(document).ready(function () {
    const dropZone = $('#drop-zone');
    const fileInput = $('#file-input');
    const fileListEl = $('#document-list');
    const syncAlert = $('#sync-alert');
    const trainBtn = $('#train-btn');
    const progressContainer = $('#progress-container');
    const progressBar = $('#progress-bar');
    const progressLabel = $('#progress-label');
    const progressPercent = $('#progress-percent');
    const impactCurrent = $('#impact-current');
    const impactEstimated = $('#impact-estimated');
    const fileSearch = $('#file-search');
    const fileSort = $('#file-sort');

    // Upload Modal Elements
    const uploadModal = $('#upload-modal');
    const uploadQueueContainer = $('#upload-queue-container');
    const uploadQueueList = $('#upload-queue-list');
    const confirmUploadBtn = $('#confirm-upload-btn');

    let allFiles = [];
    let queuedFiles = [];
    let currentFilter = 'all';
    let currentVectorsIndexed = 0;
    let isOutOfSync = false;
    let currentFreeSpace = '-';

    // Initialization
    fetchFiles();
    fetchInfo();
    checkTrainingStatus();
    updateHeaderStatus();

    // --- Toast & Confirm Modal Helpers ---
    function showToast(message, type = 'info') {
        const styles = {
            success: 'bg-success-container text-on-success-container border-[#BBF7D0]',
            error: 'bg-light-error-container text-light-on-error-container border-[#FFB4AB]',
            warning: 'bg-warning-container text-on-warning-container border-[#FDE68A]',
            info: 'bg-light-surface-container-lowest text-light-on-surface border-light-outline-variant'
        };
        const icons = {
            success: 'check_circle',
            error: 'error',
            warning: 'warning',
            info: 'info'
        };
        const toast = $(`
            <div class="pointer-events-auto toast-enter flex items-start gap-2.5 px-4 py-3 rounded-md border shadow-lg font-body text-body-sm max-w-sm ${styles[type] || styles.info}">
                <span class="material-symbols-outlined text-title-lg shrink-0" aria-hidden="true">${icons[type] || icons.info}</span>
                <span class="leading-snug">${escapeHtml(message)}</span>
            </div>
        `);
        $('#toast-container').append(toast);
        setTimeout(() => {
            toast.fadeOut(250, () => toast.remove());
        }, 3800);
    }

    function showConfirmModal({ title, message, confirmText = 'Confirm', danger = true, onConfirm }) {
        $('#confirm-title').text(title);
        $('#confirm-message').text(message);
        $('#confirm-ok-btn')
            .text(confirmText)
            .attr('class', danger
                ? 'px-gutter-md py-gutter-sm font-label text-label-lg text-light-on-error bg-light-error hover:brightness-110 rounded shadow-sm transition'
                : 'px-gutter-md py-gutter-sm font-label text-label-lg text-light-on-primary bg-light-primary hover:bg-light-primary-container rounded shadow-sm transition');

        $('#confirm-icon-wrap')
            .attr('class', danger
                ? 'w-10 h-10 rounded bg-light-error-container text-light-on-error-container flex items-center justify-center shrink-0'
                : 'w-10 h-10 rounded bg-light-surface-container text-light-primary flex items-center justify-center shrink-0');

        $('#confirm-modal').removeClass('hidden').addClass('flex');

        $('#confirm-ok-btn').off('click').on('click', async function () {
            $('#confirm-modal').addClass('hidden').removeClass('flex');
            if (onConfirm) await onConfirm();
        });
    }

    $('#confirm-cancel-btn').on('click', () => $('#confirm-modal').addClass('hidden').removeClass('flex'));
    $('#confirm-modal').on('click', function (e) {
        if ($(e.target).is(this)) $(this).addClass('hidden').removeClass('flex');
    });

    function escapeHtml(text) {
        return $('<div>').text(text).html();
    }

    function parseSizeToBytes(sizeStr) {
        if (!sizeStr) return 0;
        const match = String(sizeStr).trim().match(/^([\d.]+)\s*(B|KB|MB|GB|TB)$/i);
        if (!match) return 0;
        const val = parseFloat(match[1]);
        const unit = match[2].toUpperCase();
        const mult = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };
        return val * (mult[unit] || 1);
    }

    function formatBytes(bytes) {
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        let i = 0;
        let val = bytes;
        while (val >= 1024 && i < units.length - 1) {
            val /= 1024;
            i++;
        }
        return `${val.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
    }

    function setNavStatus(mode, title) {
        const badge = $('#nav-status-badge');
        const dot = $('#nav-status-dot');
        const ping = $('#nav-status-ping');
        const text = $('#nav-status-text');

        badge.removeClass('bg-light-surface-container-low text-light-on-surface-variant bg-success-container text-on-success-container bg-warning-container text-on-warning-container bg-light-error-container text-light-on-error-container');
        dot.removeClass('bg-light-outline bg-success bg-warning bg-light-error');
        ping.removeClass('bg-success bg-warning bg-light-error animate-ping').addClass('hidden');

        if (mode === 'active') {
            badge.addClass('bg-success-container text-on-success-container');
            dot.addClass('bg-success');
            ping.removeClass('hidden').addClass('bg-success animate-ping');
            text.text('Index Active');
        } else if (mode === 'warning') {
            badge.addClass('bg-warning-container text-on-warning-container');
            dot.addClass('bg-warning');
            text.text('Not Indexed');
        } else {
            badge.addClass('bg-light-error-container text-light-on-error-container');
            dot.addClass('bg-light-error');
            text.text('Offline');
        }

        if (title) badge.attr('title', title);
    }

    // --- Upload Modal Logic ---
    function openUploadModal() {
        $('#upload-free-space').text(currentFreeSpace);
        uploadModal.removeClass('hidden').addClass('flex');
    }

    function closeUploadModal() {
        uploadModal.addClass('hidden').removeClass('flex');
        queuedFiles = [];
        renderUploadQueue();
        fileInput.val('');
    }

    $(document).on('click', '#open-upload-modal-btn', openUploadModal);
    $('#nav-upload-btn').on('click', openUploadModal);
    $('#close-upload-modal-btn, #cancel-upload-btn').on('click', closeUploadModal);
    uploadModal.on('click', function (e) {
        if ($(e.target).is(uploadModal)) closeUploadModal();
    });

    $(document).on('keydown', function (e) {
        if (e.key === 'Escape') {
            if (!uploadModal.hasClass('hidden')) closeUploadModal();
            if (!$('#confirm-modal').hasClass('hidden')) $('#confirm-modal').addClass('hidden').removeClass('flex');
        }
    });

    // Drag & Drop inside Upload Modal
    dropZone.on('dragenter dragover dragleave drop', function (e) {
        e.preventDefault();
        e.stopPropagation();
    });

    dropZone.on('dragenter dragover', () => dropZone.addClass('drag-over'));
    dropZone.on('dragleave drop', () => dropZone.removeClass('drag-over'));

    dropZone.on('drop', function (e) {
        queueSelectedFiles(e.originalEvent.dataTransfer.files);
    });

    dropZone.on('click', function (e) {
        if (!$(e.target).closest('#browse-btn').length && e.target.id !== 'file-input') {
            fileInput.click();
        }
    });

    $('#browse-btn').on('click', function (e) {
        e.stopPropagation();
        fileInput.click();
    });

    fileInput.on('change', function (e) {
        queueSelectedFiles(e.target.files);
        fileInput.val('');
    });

    $('#clear-queue-btn').on('click', function () {
        queuedFiles = [];
        renderUploadQueue();
    });

    function queueSelectedFiles(files) {
        if (!files || files.length === 0) return;
        let rejected = 0;

        $.each(files, function (_, file) {
            const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
            if (!isPdf) {
                rejected++;
                return;
            }
            const exists = queuedFiles.some(f => f.name === file.name && f.size === file.size);
            if (!exists) queuedFiles.push(file);
        });

        if (rejected > 0) {
            showToast(`Skipped ${rejected} non-PDF file${rejected > 1 ? 's' : ''}. Only PDFs are allowed.`, 'warning');
        }
        renderUploadQueue();
    }

    function renderUploadQueue() {
        if (queuedFiles.length === 0) {
            uploadQueueContainer.addClass('hidden').removeClass('flex');
            confirmUploadBtn.prop('disabled', true);
            confirmUploadBtn.html('<span class="material-symbols-outlined text-title-lg" aria-hidden="true">check</span><span>Confirm &amp; Upload</span>');
            $('#queue-total-size').text('0 B');
            return;
        }

        uploadQueueContainer.removeClass('hidden').addClass('flex');
        $('#queue-count').text(queuedFiles.length);
        const queuedBytes = queuedFiles.reduce((sum, file) => sum + (file.size || 0), 0);
        $('#queue-total-size').text(formatBytes(queuedBytes));
        confirmUploadBtn.prop('disabled', false);
        confirmUploadBtn.html(`<span class="material-symbols-outlined text-title-lg" aria-hidden="true">check</span><span>Confirm &amp; Upload (${queuedFiles.length})</span>`);

        uploadQueueList.empty();
        $.each(queuedFiles, function (idx, file) {
            const li = $(`
                <li class="px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm">
                    <div class="flex items-center gap-gutter-sm min-w-0">
                        <span class="material-symbols-outlined text-title-lg text-light-primary shrink-0" aria-hidden="true">description</span>
                        <div class="min-w-0">
                            <p class="font-label text-label-md text-light-on-surface truncate">${escapeHtml(file.name)}</p>
                            <p class="font-mono text-mono-sm text-light-on-surface-variant">${formatBytes(file.size)}</p>
                        </div>
                    </div>
                    <button type="button" class="remove-queued-btn nav-icon-btn" data-index="${idx}" title="Remove from queue" aria-label="Remove from queue">
                        <span class="material-symbols-outlined text-body-lg" aria-hidden="true">close</span>
                    </button>
                </li>
            `);
            uploadQueueList.append(li);
        });

        $('.remove-queued-btn').on('click', function () {
            const idx = parseInt($(this).data('index'), 10);
            queuedFiles.splice(idx, 1);
            renderUploadQueue();
        });
    }

    confirmUploadBtn.on('click', async function () {
        if (queuedFiles.length === 0) return;

        const formData = new FormData();
        $.each(queuedFiles, (_, file) => formData.append('files', file));
        const count = queuedFiles.length;

        confirmUploadBtn.prop('disabled', true).html('<span class="material-symbols-outlined text-title-lg animate-spin" aria-hidden="true">progress_activity</span><span>Uploading...</span>');

        try {
            await $.ajax({
                url: '/api/v1/upload',
                type: 'POST',
                data: formData,
                processData: false,
                contentType: false,
            });
            closeUploadModal();
            showToast(`Uploaded ${count} document${count > 1 ? 's' : ''} successfully.`, 'success');
            await fetchFiles();
            await fetchInfo();
        } catch (error) {
            console.error('Upload error:', error);
            showToast('Upload failed. Please check the server and try again.', 'error');
            confirmUploadBtn.prop('disabled', false).html(`<span class="material-symbols-outlined text-title-lg" aria-hidden="true">check</span><span>Confirm &amp; Upload (${count})</span>`);
        }
    });

    // --- Search, Filter & Sort ---
    $('.filter-pill').on('click', function () {
        $('.filter-pill').removeClass('active');
        $(this).addClass('active');
        currentFilter = $(this).data('filter');
        renderFileList();
    });

    fileSearch.on('input', renderFileList);
    fileSort.on('change', renderFileList);

    // --- API Calls ---

    async function updateHeaderStatus() {
        try {
            const data = await $.ajax({ url: '/api/v1/upload/status', type: 'GET' });
            if (data.last_trained_at) {
                setNavStatus('active', `Last updated: ${data.last_trained_at}`);
            } else {
                setNavStatus('warning', 'No index has been built yet');
            }
        } catch (e) {
            setNavStatus('offline', 'Server unreachable');
        }
    }

    async function fetchFiles() {
        try {
            const files = await $.ajax({ url: '/api/v1/upload/files', type: 'GET' });
            allFiles = files || [];

            let totalPages = 0;
            let totalBytes = 0;
            $.each(allFiles, function (_, f) {
                totalPages += parseInt(f.pages || 0, 10);
                totalBytes += parseSizeToBytes(f.size);
            });

            $('#file-count-badge').text(`${allFiles.length} ${allFiles.length === 1 ? 'file' : 'files'}`);
            $('#metric-total-pages').text(totalPages.toLocaleString());
            $('#metric-total-size').text(formatBytes(totalBytes));

            const estVectors = totalPages * 3;
            impactEstimated.text(`${estVectors.toLocaleString()} vectors`);
            updateImpactDelta(currentVectorsIndexed, estVectors);

            trainBtn.prop('disabled', allFiles.length === 0);
            renderFileList();
        } catch (e) {
            console.error('Error fetching files', e);
            fileListEl.html('<div class="p-gutter-xl text-center font-body text-body-sm text-light-error">Failed to load documents.</div>');
        }
    }

    function updateImpactDelta(currentVal, estimatedVal) {
        const deltaEl = $('#impact-delta');
        const diff = estimatedVal - currentVal;
        deltaEl.removeClass('bg-light-surface-container text-light-on-surface-variant bg-success-container text-on-success-container bg-warning-container text-on-warning-container');
        if (diff > 0) {
            deltaEl.text(`+${diff} vectors`).addClass('bg-success-container text-on-success-container');
        } else if (diff < 0) {
            deltaEl.text(`${diff} vectors`).addClass('bg-warning-container text-on-warning-container');
        } else {
            deltaEl.text('No change').addClass('bg-light-surface-container text-light-on-surface-variant');
        }
    }

    function renderFileList() {
        const query = (fileSearch.val() || '').trim().toLowerCase();
        const sortBy = fileSort.val();

        let filtered = allFiles.filter(f => {
            const matchesQuery = !query || f.filename.toLowerCase().includes(query);
            const pages = parseInt(f.pages || 0, 10);
            const matchesFilter =
                currentFilter === 'all' ||
                (currentFilter === 'large' && pages > 10) ||
                (currentFilter === 'compact' && pages <= 10);
            return matchesQuery && matchesFilter;
        });

        filtered.sort((a, b) => {
            if (sortBy === 'pages') return (b.pages || 0) - (a.pages || 0);
            if (sortBy === 'size') return parseSizeToBytes(b.size) - parseSizeToBytes(a.size);
            return a.filename.localeCompare(b.filename);
        });

        if (filtered.length === 0) {
            const isEmptyLibrary = allFiles.length === 0;
            fileListEl.html(`
                <div class="p-gutter-xl text-center flex flex-col items-center justify-center gap-gutter-sm">
                    <span class="material-symbols-outlined text-headline-lg text-light-on-surface-variant" aria-hidden="true">${isEmptyLibrary ? 'upload_file' : 'filter_list_off'}</span>
                    <p class="font-title text-title-md text-light-on-surface">${isEmptyLibrary ? 'No documents uploaded yet' : 'No matching documents'}</p>
                    <p class="font-body text-body-sm text-light-on-surface-variant">${isEmptyLibrary ? 'Click "Upload PDFs" above to add your first document.' : 'Try clearing your search query or switching back to the All filter.'}</p>
                </div>
            `);
            return;
        }

        fileListEl.empty();
        $.each(filtered, function (_, file) {
            const pages = parseInt(file.pages || 0, 10);
            const estChunks = pages * 3;
            const encodedName = encodeURIComponent(file.filename);
            const statusBadge = isOutOfSync
                ? 'bg-warning-container text-on-warning-container'
                : 'bg-success-container text-on-success-container';

            const row = $(`
                <div class="doc-row px-gutter-lg py-gutter-sm flex items-center justify-between gap-gutter-md" data-name="${escapeHtml(file.filename)}" data-pages="${pages}">
                    <div class="flex items-center gap-gutter-md min-w-0">
                        <div class="w-10 h-10 rounded bg-light-surface-container-low text-light-primary flex items-center justify-center shrink-0">
                            <span class="material-symbols-outlined text-title-lg" aria-hidden="true">description</span>
                        </div>
                        <div class="flex flex-col min-w-0">
                            <span class="font-title text-title-md text-light-on-surface break-words">${escapeHtml(file.filename)}</span>
                            <div class="flex flex-wrap items-center gap-gutter-sm font-body text-body-sm text-light-on-surface-variant">
                                <span class="font-mono text-mono-sm tabular-nums">${pages} ${pages === 1 ? 'page' : 'pages'}</span>
                                <span aria-hidden="true">·</span>
                                <span class="font-mono text-mono-sm tabular-nums">${escapeHtml(file.size)}</span>
                                <span aria-hidden="true">·</span>
                                <span class="font-mono text-mono-sm tabular-nums">${estChunks} chunks</span>
                            </div>
                        </div>
                    </div>
                    <div class="flex items-center gap-gutter-sm shrink-0">
                        <span class="hidden sm:inline-flex items-center px-gutter-sm py-0.5 rounded-full ${statusBadge} font-label text-label-md">${isOutOfSync ? 'Sync pending' : 'Indexed'}</span>
                        <a href="/api/v1/upload/files/view/${encodedName}" target="_blank" class="inline-flex items-center justify-center w-9 h-9 rounded text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface transition-colors" title="Preview PDF" aria-label="Preview ${escapeHtml(file.filename)}">
                            <span class="material-symbols-outlined text-title-lg" aria-hidden="true">visibility</span>
                        </a>
                        <button type="button" class="delete-doc-btn inline-flex items-center justify-center w-9 h-9 rounded text-light-on-surface-variant hover:bg-light-error-container hover:text-light-on-error-container transition-colors" data-filename="${escapeHtml(file.filename)}" title="Delete document" aria-label="Delete ${escapeHtml(file.filename)}">
                            <span class="material-symbols-outlined text-title-lg" aria-hidden="true">delete</span>
                        </button>
                    </div>
                </div>
            `);
            fileListEl.append(row);
        });

        $('.delete-doc-btn').on('click', function () {
            const filename = $(this).data('filename');
            showConfirmModal({
                title: 'Delete Document?',
                message: `Are you sure you want to remove "${filename}" from your knowledge base? You will need to re-index afterwards.`,
                confirmText: 'Delete File',
                danger: true,
                onConfirm: async () => {
                    try {
                        await $.ajax({ url: `/api/v1/upload/files/${encodeURIComponent(filename)}`, type: 'DELETE' });
                        showToast(`Deleted "${filename}"`, 'info');
                        await fetchFiles();
                        await fetchInfo();
                    } catch (e) {
                        showToast('Failed to delete file.', 'error');
                    }
                }
            });
        });
    }

    async function fetchInfo() {
        try {
            const data = await $.ajax({ url: '/api/v1/upload/info', type: 'GET' });

            const pdfCount = parseInt(data.pdf_count || 0, 10);
            const trainedFiles = parseInt(data.no_of_files_to_train || 0, 10);
            const vectors = parseInt(data.vectors_indexed || 0, 10);
            currentVectorsIndexed = vectors;

            $('#info-pdf-count').text(pdfCount);
            $('#metric-pdf-count').text(pdfCount);
            $('#metric-trained-files').text(`${trainedFiles} file${trainedFiles === 1 ? '' : 's'} in active index`);

            $('#info-vectors').text(vectors.toLocaleString());
            impactCurrent.text(`${vectors.toLocaleString()} vectors`);

            const avgPerDoc = trainedFiles > 0 ? Math.round(vectors / trainedFiles) : 0;
            $('#metric-avg-vectors').text(`~${avgPerDoc} / doc`);

            $('#info-last-trained').text(data.last_trained_at || 'Never');
            $('#info-model-emb').text(data.embedding_model || '-').attr('title', data.embedding_model || '');
            $('#info-model-llm').text(data.llm_model || '-').attr('title', data.llm_model || '');
            currentFreeSpace = data.free_space || '-';
            $('#info-free-space').text(currentFreeSpace);
            $('#upload-free-space').text(currentFreeSpace);

            const estVal = parseInt(impactEstimated.text().replace(/,/g, ''), 10) || 0;
            updateImpactDelta(vectors, estVal);

            isOutOfSync = pdfCount !== trainedFiles;
            if (isOutOfSync) {
                syncAlert.removeClass('hidden');
                $('#metric-sync-badge')
                    .text('Out of sync')
                    .attr('class', 'inline-flex items-center px-gutter-sm py-0.5 rounded-full bg-warning-container text-on-warning-container font-label text-label-md');
                $('#metric-index-health').text('Re-indexing recommended').addClass('text-on-warning-container').removeClass('text-light-on-surface-variant');
            } else {
                syncAlert.addClass('hidden');
                $('#metric-sync-badge')
                    .text(pdfCount > 0 ? 'Synced' : 'Empty')
                    .attr('class', pdfCount > 0
                        ? 'inline-flex items-center px-gutter-sm py-0.5 rounded-full bg-success-container text-on-success-container font-label text-label-md'
                        : 'inline-flex items-center px-gutter-sm py-0.5 rounded-full bg-light-surface-container text-light-on-surface-variant font-label text-label-md');
                $('#metric-index-health')
                    .text(data.last_trained_at ? 'Index up to date' : 'Run training to build index')
                    .removeClass('text-on-warning-container')
                    .addClass('text-light-on-surface-variant');
            }

            if (allFiles.length > 0) renderFileList();
        } catch (e) {
            console.log('Could not fetch info', e);
        }
    }

    // --- Training Logic ---

    window.scrollToTrain = function () {
        $('html, body').animate({
            scrollTop: $('#train-btn').offset().top - 120
        }, 450);
        $('#train-btn').addClass('ring-4 ring-light-primary/30');
        setTimeout(() => $('#train-btn').removeClass('ring-4 ring-light-primary/30'), 1100);
    };

    function setIdleTrainButton() {
        trainBtn.html('<span class="material-symbols-outlined text-title-lg" aria-hidden="true">bolt</span><span id="train-btn-label" class="whitespace-nowrap">Train / Index Documents</span>');
    }

    trainBtn.on('click', async function () {
        trainBtn.prop('disabled', true);
        try {
            await $.ajax({ url: '/api/v1/upload/train', type: 'POST' });
            pollTrainingStatus();
        } catch (e) {
            showToast('Failed to start training.', 'error');
            trainBtn.prop('disabled', false);
        }
    });

    async function checkTrainingStatus() {
        try {
            const state = await $.ajax({ url: '/api/v1/upload/train/status', type: 'GET' });
            if (state.is_training) {
                pollTrainingStatus();
            }
        } catch (e) { }
    }

    function pollTrainingStatus() {
        progressContainer.removeClass('hidden');
        trainBtn.prop('disabled', true);
        trainBtn.html('<span class="material-symbols-outlined text-title-lg animate-spin" aria-hidden="true">progress_activity</span><span id="train-btn-label" class="whitespace-nowrap">Indexing in progress...</span>');
        $('#index-status').text('TRAINING').removeClass('bg-light-surface-container text-light-on-surface-variant').addClass('bg-light-surface-container text-light-primary');

        const interval = setInterval(async () => {
            try {
                const state = await $.ajax({ url: '/api/v1/upload/train/status', type: 'GET' });

                progressBar.css('width', `${state.progress}%`);
                progressLabel.html(`<span class="material-symbols-outlined text-body-lg animate-spin" aria-hidden="true">progress_activity</span><span>${escapeHtml(state.stage)}</span>`);
                progressPercent.text(`${state.progress}%`);

                if (!state.is_training) {
                    clearInterval(interval);
                    setTimeout(() => {
                        progressContainer.addClass('hidden');
                        trainBtn.prop('disabled', allFiles.length === 0);
                        setIdleTrainButton();
                        $('#index-status').text('IDLE').removeClass('bg-light-surface-container text-light-primary').addClass('bg-light-surface-container text-light-on-surface-variant');
                        fetchInfo();
                        updateHeaderStatus();
                        showToast(state.message || 'Index updated successfully.', state.stage === 'Error' ? 'error' : 'success');
                    }, 700);
                }
            } catch (e) {
                clearInterval(interval);
                trainBtn.prop('disabled', false);
                setIdleTrainButton();
            }
        }, 1000);
    }
});
