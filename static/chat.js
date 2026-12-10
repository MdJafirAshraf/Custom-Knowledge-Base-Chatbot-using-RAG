// --- Client ID Management ---
function getClientId() {
    let id = localStorage.getItem('rag_client_id');
    if (!id) {
        id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            var r = Math.random() * 16 | 0, v = c == 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
        localStorage.setItem('rag_client_id', id);
    }
    return id;
}

const clientId = getClientId();
let isGenerating = false;
let currentXhr = null;
let latestSources = [];
let indexedChunks = null;

// --- DOM Elements ---
const chatContainer = $('#chat-container');
const userInput = $('#user-input');
const sendBtn = $('#send-btn');
const resetBtn = $('#reset-chat-btn');
const loadingState = $('#loading-state');
const cancelBtn = $('#cancel-btn');
const indexFreshnessEl = $('#index-freshness');
const vectorsPopupModal = $('#vectors-popup-modal');
const vectorsPopupList = $('#vectors-popup-list');
const vectorsBadgeCount = $('#vectors-badge-count');

// Settings Inputs
const optTopK = $('#opt-topk');
const optTokens = $('#opt-tokens');
const optTemp = $('#opt-temp');
const optRaw = $('#opt-raw');

// --- Initialization ---
$(document).ready(function () {
    fetchStatus();
    fetchHubInfo();

    // Sync Range Inputs
    optTopK.on('input', function () { $('#val-topk').text($(this).val()); });
    optTemp.on('input', function () { $('#val-temp').text($(this).val()); });

    // Behavior Presets
    $('.preset-pill').on('click', function () {
        $('.preset-pill').removeClass('active');
        $(this).addClass('active');
        const temp = $(this).data('temp');
        const topk = $(this).data('topk');
        optTemp.val(temp).trigger('input');
        optTopK.val(topk).trigger('input');
        showToast(`Applied ${$(this).text().trim()} preset (Top K: ${topk}, Temp: ${temp})`, 'info');
    });

    // Mobile Settings Sidebar Drawer
    $('#mobile-settings-btn').on('click', openMobileSidebar);
    $('#close-sidebar-btn, #sidebar-backdrop').on('click', closeMobileSidebar);

    // Top Vectors Popup Modal
    $('#open-vectors-popup-btn').on('click', () => openVectorsPopup(latestSources, 0));
    $('#close-vectors-popup-btn').on('click', closeVectorsPopup);
    vectorsPopupModal.on('click', function (e) {
        if ($(e.target).is(vectorsPopupModal)) closeVectorsPopup();
    });

    // Confirm Modal Close
    $('#confirm-cancel-btn').on('click', () => $('#confirm-modal').addClass('hidden').removeClass('flex'));
    $('#confirm-modal').on('click', function (e) {
        if ($(e.target).is(this)) $(this).addClass('hidden').removeClass('flex');
    });

    $(document).on('keydown', function (e) {
        if (e.key === 'Escape') {
            if (!vectorsPopupModal.hasClass('hidden')) closeVectorsPopup();
            if (!$('#confirm-modal').hasClass('hidden')) $('#confirm-modal').addClass('hidden').removeClass('flex');
        }
    });

    // Interactive Prompt Chips
    $(document).on('click', '.prompt-chip', function () {
        const promptText = $(this).data('prompt') || $(this).find('p:last').text().trim();
        userInput.val(promptText).trigger('input').focus();
        submitMessage();
    });

    // Textarea Auto-resize
    userInput.on('input', function () {
        this.style.height = 'auto';
        this.style.height = Math.min(this.scrollHeight, 160) + 'px';
        if (this.value === '') this.style.height = '28px';
    });

    // Enter to send
    userInput.on('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submitMessage();
        }
    });

    sendBtn.on('click', submitMessage);
    resetBtn.on('click', confirmResetChat);

    cancelBtn.on('click', function () {
        if (currentXhr) {
            currentXhr.abort();
        }
    });
});

// --- Toast & Modal Helpers ---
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
    }, 3500);
}

function openMobileSidebar() {
    $('#settings-sidebar').removeClass('-translate-x-full');
    $('#sidebar-backdrop').removeClass('hidden');
}

function closeMobileSidebar() {
    $('#settings-sidebar').addClass('-translate-x-full');
    $('#sidebar-backdrop').addClass('hidden');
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

async function fetchStatus() {
    try {
        const data = await $.ajax({ url: '/api/v1/upload/status', type: 'GET' });

        $('#sidebar-vectors-count').text(data.vectors_indexed || '0');
        vectorsBadgeCount.text(data.vectors_indexed || '0');

        if (data.last_trained_at) {
            indexFreshnessEl.text(data.last_trained_at);
            setNavStatus('active', `${data.vectors_indexed} vectors • Updated ${data.last_trained_at}`);
        } else {
            indexFreshnessEl.text('Not indexed');
            setNavStatus('warning', 'No index has been built yet');
        }
    } catch (e) {
        indexFreshnessEl.text('Offline');
        setNavStatus('offline', 'Server unreachable');
    }
}

async function fetchHubInfo() {
    try {
        const info = await $.ajax({ url: '/api/v1/upload/info', type: 'GET' });
        const docs = info.pdf_count || 0;
        const vectors = info.vectors_indexed || 0;
        const llm = info.llm_model || 'LLM';
        $('#hub-kb-summary').text(`${docs} documents · ${vectors} vectors ready · ${llm}`);
    } catch (e) {
        $('#hub-kb-summary').text('Ready to search your documents');
    }
}

// --- Core Chat Logic ---

async function submitMessage() {
    const text = userInput.val().trim();
    if (!text || isGenerating) return;

    $('#welcome-state').addClass('hidden');

    userInput.val('');
    userInput.css('height', '28px');
    appendUserMessage(text);
    startLoadingUI();

    const payload = {
        question: text,
        client_id: clientId,
        top_k: parseInt(optTopK.val(), 10),
        max_tokens: parseInt(optTokens.val(), 10),
        temperature: parseFloat(optTemp.val()),
        show_raw: optRaw.is(':checked')
    };

    try {
        currentXhr = $.ajax({
            url: '/api/v1/chat/message',
            type: 'POST',
            contentType: 'application/json',
            data: JSON.stringify(payload)
        });

        const data = await currentXhr;
        stopLoadingUI();

        const sources = data.sources || [];
        latestSources = sources;
        vectorsBadgeCount.text(sources.length);

        await typeWriterEffect(data.answer || '', sources);
    } catch (error) {
        stopLoadingUI();
        if (error.statusText === 'abort') {
            appendSystemMessage('Generation stopped by user.');
            showToast('Generation stopped.', 'warning');
        } else {
            let errMsg = 'Network error';
            try {
                const parsed = JSON.parse(error.responseText);
                errMsg = parsed.detail || error.responseText;
            } catch (_) {
                if (error.responseText) errMsg = error.responseText;
            }
            appendSystemMessage('Error: ' + errMsg);
            showToast(errMsg, 'error');
        }
    } finally {
        currentXhr = null;
    }
}

function confirmResetChat() {
    $('#confirm-modal').removeClass('hidden').addClass('flex');
    $('#confirm-ok-btn').off('click').on('click', async function () {
        $('#confirm-modal').addClass('hidden').removeClass('flex');
        try {
            await $.ajax({
                url: `/api/v1/chat/reset?client_id=${clientId}`,
                type: 'POST'
            });
            window.location.reload();
        } catch (e) {
            showToast('Failed to reset chat history.', 'error');
        }
    });
}

// --- Rendering Functions ---

function appendUserMessage(text) {
    const div = $(`
        <div class="flex gap-3 max-w-3xl mx-auto justify-end fade-in mb-gutter-md">
            <div class="bg-light-primary text-light-on-primary rounded-md rounded-tr-sm px-gutter-md py-gutter-sm font-body text-body-md max-w-[82%] shadow-sm">
                <p class="whitespace-pre-wrap leading-relaxed">${escapeHtml(text)}</p>
            </div>
            <div class="w-8 h-8 rounded bg-light-surface-container flex items-center justify-center text-light-on-surface-variant shrink-0 mt-0.5">
                <span class="material-symbols-outlined text-title-lg" aria-hidden="true">person</span>
            </div>
        </div>
    `);
    chatContainer.append(div);
    scrollToBottom();
}

function createBotMessageContainer() {
    const div = $(`
        <div class="flex gap-3 max-w-3xl mx-auto fade-in mb-gutter-md">
            <div class="w-8 h-8 rounded bg-light-primary flex items-center justify-center text-light-on-primary shrink-0 mt-0.5 shadow-sm">
                <span class="material-symbols-outlined text-title-lg" aria-hidden="true">deployed_code</span>
            </div>
            <div class="flex-1 min-w-0 flex flex-col gap-gutter-sm">
                <div class="bg-light-surface-container-lowest border border-light-outline-variant rounded-md rounded-tl-sm px-gutter-md py-gutter-md shadow-sm font-body text-body-md prose max-w-none message-content"></div>
                <div class="message-actions hidden flex flex-wrap items-center gap-gutter-sm px-1">
                    <button type="button" class="toggle-chunks-btn hidden inline-flex items-center gap-2 font-label text-label-md text-light-primary bg-light-surface-container-low hover:bg-light-surface-container border border-light-outline-variant px-gutter-md py-1.5 rounded transition">
                        <span class="material-symbols-outlined text-body-lg" aria-hidden="true">hub</span>
                        <span class="toggle-chunks-label">Show Top Vectors</span>
                        <span class="material-symbols-outlined text-body-lg toggle-chunks-icon transition-transform duration-200" aria-hidden="true">expand_more</span>
                    </button>
                    <button type="button" class="popup-chunks-btn hidden inline-flex items-center gap-1.5 font-label text-label-md text-light-on-surface-variant hover:text-light-primary bg-light-surface-container-lowest hover:bg-light-surface-container-low border border-light-outline-variant px-gutter-md py-1.5 rounded transition">
                        <span class="material-symbols-outlined text-body-lg" aria-hidden="true">open_in_new</span>
                        <span>Chunks Popup</span>
                    </button>
                    <button type="button" class="copy-answer-btn inline-flex items-center gap-1.5 font-label text-label-md text-light-on-surface-variant hover:text-light-on-surface px-2.5 py-1.5 rounded hover:bg-light-surface-container-low transition ml-auto">
                        <span class="material-symbols-outlined text-body-lg" aria-hidden="true">content_copy</span>
                        <span>Copy</span>
                    </button>
                </div>
                <div class="sources-container hidden flex flex-col gap-gutter-sm pt-1"></div>
            </div>
        </div>
    `);
    chatContainer.append(div);
    return div;
}

async function typeWriterEffect(text, sources) {
    const container = createBotMessageContainer();
    const contentDiv = container.find('.message-content');
    const actionsDiv = container.find('.message-actions');
    const copyBtn = container.find('.copy-answer-btn');

    let i = 0;
    const step = text.length > 400 ? 4 : 1;
    const speed = 10;

    return new Promise((resolve) => {
        const interval = setInterval(() => {
            if (i < text.length) {
                i = Math.min(i + step, text.length);
                contentDiv.text(text.slice(0, i));
                scrollToBottom();
            } else {
                clearInterval(interval);
                contentDiv.html(marked.parse(text));
                actionsDiv.removeClass('hidden');

                copyBtn.on('click', function () {
                    navigator.clipboard.writeText(text).then(() => {
                        showToast('Answer copied to clipboard', 'success');
                    });
                });

                if (sources && sources.length > 0) {
                    renderSourcesAccordion(container, sources);
                }
                scrollToBottom();
                resolve();
            }
        }, speed);
    });
}

function renderSourcesAccordion(messageContainer, sources) {
    const toggleBtn = messageContainer.find('.toggle-chunks-btn');
    const popupBtn = messageContainer.find('.popup-chunks-btn');
    const toggleLabel = messageContainer.find('.toggle-chunks-label');
    const toggleIcon = messageContainer.find('.toggle-chunks-icon');
    const sourcesContainer = messageContainer.find('.sources-container');

    const autoShow = optRaw.is(':checked');
    toggleBtn.removeClass('hidden');
    popupBtn.removeClass('hidden');

    popupBtn.on('click', () => openVectorsPopup(sources, 0));

    function setExpanded(expanded) {
        if (expanded) {
            sourcesContainer.removeClass('hidden').addClass('flex');
            toggleLabel.text(`Hide Top Vectors (${sources.length})`);
            toggleIcon.addClass('rotate-180');
        } else {
            sourcesContainer.addClass('hidden').removeClass('flex');
            toggleLabel.text(`Show Top Vectors (${sources.length})`);
            toggleIcon.removeClass('rotate-180');
        }
    }

    $.each(sources, function (idx, src) {
        const snippet = src.text.length > 160 ? src.text.substring(0, 160) + '...' : src.text;
        const card = $(`
            <div class="bg-light-surface-container-lowest border border-light-outline-variant hover:border-light-primary rounded-md p-gutter-sm transition cursor-pointer group">
                <div class="flex items-center justify-between gap-gutter-sm mb-1.5">
                    <div class="flex items-center gap-gutter-sm min-w-0">
                        <span class="w-5 h-5 rounded bg-light-surface-container text-light-primary font-mono text-[10px] font-semibold flex items-center justify-center shrink-0">#${idx + 1}</span>
                        <span class="font-label text-label-md text-light-on-surface truncate" title="${escapeHtml(src.file)}">
                            <span class="material-symbols-outlined text-body-lg text-light-primary mr-1" aria-hidden="true">description</span>${escapeHtml(src.file)}
                        </span>
                        <span class="font-mono text-mono-sm text-light-on-surface-variant shrink-0">pg ${src.page}</span>
                    </div>
                    <div class="flex items-center gap-gutter-sm shrink-0">
                        <span class="bg-light-surface-container text-light-on-surface-variant font-mono px-2 py-0.5 rounded text-mono-sm">Score: ${src.score}</span>
                        <span class="font-label text-label-md text-light-primary group-hover:underline">Inspect</span>
                    </div>
                </div>
                <p class="font-mono text-mono-sm text-light-on-surface-variant leading-relaxed bg-light-surface-container-low p-2 rounded border border-light-outline-variant">${escapeHtml(snippet)}</p>
            </div>
        `);

        card.on('click', () => openVectorsPopup(sources, idx));
        sourcesContainer.append(card);
    });

    setExpanded(autoShow);

    toggleBtn.on('click', function () {
        const currentlyHidden = sourcesContainer.hasClass('hidden');
        setExpanded(currentlyHidden);
    });
}

// --- Top Vectors Master-Detail Popup ---
async function openVectorsPopup(sources, activeIndex = 0) {
    vectorsPopupModal.removeClass('hidden').addClass('flex');

    // No retrieved sources yet? Browse the chunks that are actually in the index.
    if ((!sources || sources.length === 0) && indexedChunks === null) {
        vectorsPopupList.html(`
            <div class="p-gutter-md text-center font-body text-body-sm text-light-on-surface-variant flex items-center justify-center gap-2">
                <span class="material-symbols-outlined text-body-lg animate-spin" aria-hidden="true">progress_activity</span>
                <span>Loading indexed chunks...</span>
            </div>
        `);
        try {
            const data = await $.ajax({ url: '/api/v1/upload/chunks', type: 'GET' });
            indexedChunks = data.chunks || [];
            vectorsBadgeCount.text(indexedChunks.length);
        } catch (e) {
            indexedChunks = [];
            showToast('Could not load indexed chunks.', 'error');
        }
    }

    if (!sources || sources.length === 0) {
        sources = indexedChunks || [];
    }

    vectorsPopupList.empty();

    if (!sources || sources.length === 0) {
        $('#vectors-detail-empty').removeClass('hidden');
        $('#vectors-detail-content').addClass('hidden');
        return;
    }

    $('#vectors-detail-empty').addClass('hidden');
    $('#vectors-detail-content').removeClass('hidden');

    $.each(sources, function (idx, src) {
        const scoreLabel = (src.score === null || src.score === undefined) ? 'Indexed' : src.score;
        const item = $(`
            <button type="button" class="vector-list-item w-full text-left p-gutter-sm rounded-md border transition ${idx === activeIndex ? 'bg-light-surface-container-lowest border-light-primary ring-2 ring-light-primary/15' : 'bg-light-surface-container-lowest/70 border-light-outline-variant hover:border-light-primary'}">
                <div class="flex items-center justify-between gap-gutter-sm mb-1">
                    <span class="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold ${idx === activeIndex ? 'bg-light-primary text-light-on-primary' : 'bg-light-surface-container text-light-on-surface-variant'}">#${idx + 1}</span>
                    <span class="font-mono text-[10px] font-semibold text-light-on-surface-variant">${scoreLabel === 'Indexed' ? 'Indexed' : `Score: ${scoreLabel}`}</span>
                </div>
                <p class="font-label text-label-md text-light-on-surface truncate">${escapeHtml(src.file)}</p>
                <p class="font-body text-body-sm text-light-on-surface-variant mt-0.5">Page ${src.page}</p>
            </button>
        `);

        item.on('click', () => {
            openVectorsPopup(sources, idx);
        });
        vectorsPopupList.append(item);
    });

    const selected = sources[activeIndex] || sources[0];
    $('#detail-rank').text(`#${activeIndex + 1}`);
    $('#detail-filename').text(selected.file);
    $('#detail-page').text(selected.page);
    $('#detail-score').text((selected.score === null || selected.score === undefined) ? 'Indexed chunk' : selected.score);
    $('#detail-text').text(selected.text);
    $('#detail-open-pdf').attr('href', `/api/v1/upload/files/view/${encodeURIComponent(selected.file)}#page=${selected.page}`);

    $('#copy-chunk-btn').off('click').on('click', function () {
        navigator.clipboard.writeText(selected.text).then(() => {
            showToast('Chunk text copied to clipboard', 'success');
        });
    });
}

function closeVectorsPopup() {
    vectorsPopupModal.addClass('hidden').removeClass('flex');
}

function appendSystemMessage(msg) {
    const div = $(`<div class="text-center font-body text-body-sm text-light-on-surface-variant my-gutter-md italic"></div>`).text(msg);
    chatContainer.append(div);
    scrollToBottom();
}

// --- UI State Helpers ---

function startLoadingUI() {
    isGenerating = true;
    sendBtn.prop('disabled', true);
    loadingState.removeClass('hidden');

    const tempDiv = $(`
        <div id="temp-spinner" class="flex gap-3 max-w-3xl mx-auto fade-in mb-gutter-md">
            <div class="w-8 h-8 rounded bg-light-primary flex items-center justify-center text-light-on-primary shrink-0 shadow-sm">
                <span class="material-symbols-outlined text-title-lg" aria-hidden="true">deployed_code</span>
            </div>
            <div class="bg-light-surface-container-lowest border border-light-outline-variant rounded-md rounded-tl-sm px-gutter-md py-gutter-sm shadow-sm flex items-center gap-1.5">
                <div class="w-2 h-2 bg-light-primary rounded-full animate-bounce"></div>
                <div class="w-2 h-2 bg-light-primary rounded-full animate-bounce" style="animation-delay: 0.15s"></div>
                <div class="w-2 h-2 bg-light-primary rounded-full animate-bounce" style="animation-delay: 0.3s"></div>
            </div>
        </div>
    `);
    chatContainer.append(tempDiv);
    scrollToBottom();
}

function stopLoadingUI() {
    isGenerating = false;
    sendBtn.prop('disabled', false);
    loadingState.addClass('hidden');
    $('#temp-spinner').remove();
}

function scrollToBottom() {
    chatContainer.scrollTop(chatContainer[0].scrollHeight);
}

function escapeHtml(text) {
    return $('<div>').text(text).html();
}
