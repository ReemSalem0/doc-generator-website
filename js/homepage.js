import { saveTemplate, getAllTemplates, saveTemplateOrder, getTemplateOrder, deleteTemplates } from "./db.js";
import { filterTemplates, onSearchChange, resetSearch } from "./search.js";
import { addDisplayNames, promptRename } from "./rename.js";
import { showThumbnail, forgetThumbnails } from "./thumbnails.js";
import { t, toggleLanguage, translate } from "./i18n.js";

const emptyState = document.getElementById("emptyState");
const templatesView = document.getElementById("templatesView");
const topActions = document.querySelector(".top-actions");
const templatesList = document.querySelector(".templates-list");
const templateItem = document.getElementById("templateItem");
const fileInput = document.getElementById("templateFileInput");

const editBtn = document.getElementById("editBtn");
const editToolbar = document.querySelector(".edit-toolbar");
const selectAllBtn = document.getElementById("selectAllBtn");
const deleteSelectedBtn = document.getElementById("deleteSelectedBtn");

const noResults = document.querySelector(".no-results");

let currentTemplates = []; // the list as currently shown
let isEditing = false;
const selectedIds = new Set(); // ids of ticked templates
let draggedCard = null; //the card being dragged, if any
let lastPointerY = 0; //where the finger is while dragging
let autoScrollFrame = null; //the running auto scroll loop

const langBtn = document.getElementById("langBtn");
langBtn.textContent = t("common.language");
langBtn.addEventListener("click", toggleLanguage);

//Redraw the parts built by JavaScript when the language changes
window.addEventListener("languagechange", () => {
    langBtn.textContent = t("common.language");
    editBtn.textContent = isEditing ? t("home.done") : t("home.edit");
    updateToolbar();
    renderTemplateList(filterTemplates(currentTemplates));
});

//Every "add template" button opens file picker
document.querySelectorAll(".add-template-trigger").forEach((button) => {
    button.addEventListener("click", () => fileInput.click());
});

//Runs after the user picks a file
fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    if (!file) return; //user cancelled

    if (!file.name.toLowerCase().endsWith(".docx")) {
        alert(t("home.badFileType"));
        fileInput.value = "";
        return;
    }

    try {
        await saveTemplate(file);
        await showHomepage(); //redraws the page so the new template appears
    } catch (error) {
        console.error(error);
        alert(t("home.saveFailed"));
    }

    fileInput.value = ""; //so picking the same file again triggers "change"
});

//Draws only the templates matching the search
function applySearch() {
    const visible = filterTemplates(currentTemplates);
    renderTemplateList(visible);
    noResults.hidden = visible.length > 0;
}

onSearchChange(applySearch);

//Edit /Done button
editBtn.addEventListener("click", () => setEditMode(!isEditing));

function setEditMode(on) {
    isEditing = on;
    templatesView.classList.toggle("editing", on);
    editToolbar.hidden = !on;
    editBtn.textContent = on ? t("home.done") : t("home.edit");
    selectedIds.clear();
    resetSearch(on);
    noResults.hidden = true;
    renderTemplateList(currentTemplates);
    updateToolbar();
}

// one listener for every click in the list (event delegation)
templatesList.addEventListener("click", async (event) => {
    const card = event.target.closest(".template-card");
    if (!card) return;
    const id = Number(card.dataset.id);

    // Normal mode: only the trash can does something; links work as usual
    if (!isEditing) {
        if (event.target.closest(".remove-template-btn")) {
            await deleteWithConfirm([id]);
        }
        return;
    }

    // Edit mode: ignore the click that ends a drag
    if (event.target.closest(".drag-handle")) return;

    //Edit mode: rename
    if (event.target.closest(".rename-template-btn")) {
        const template = currentTemplates.find((tpl) => tpl.id === id);
        if (await promptRename(template)) {
            renderTemplateList(currentTemplates);
        }
        return;
    }

    // Tapping the card (not the checkbox itself) toggles its checkbox
    const checkbox = card.querySelector(".select-template");
    if (!event.target.closest(".select-template")) {
        event.preventDefault();   // don't open the form while editing
        checkbox.checked = !checkbox.checked;
    }

    toggleSelected(id, checkbox.checked);
});

function toggleSelected(id, isSelected) {
    if (isSelected) {
        selectedIds.add(id);
    } else {
        selectedIds.delete(id);
    }
    updateToolbar();
}

function updateToolbar() {
    const count = selectedIds.size;
    const allSelected = count > 0 && count === currentTemplates.length;

    deleteSelectedBtn.disabled = count === 0;
    deleteSelectedBtn.textContent = count > 0 ? t("home.deleteCount", { count }) : t("home.delete");
    selectAllBtn.textContent = allSelected ? t("home.deselectAll") : t("home.selectAll");
}

//Select all / Deselect all
selectAllBtn.addEventListener("click", () => {
    const allSelected = selectedIds.size === currentTemplates.length;

    selectedIds.clear();
    if (!allSelected) {
        currentTemplates.forEach((template) => selectedIds.add(template.id));
    }

    renderTemplateList(currentTemplates);
    updateToolbar();
});

//Delete selected
deleteSelectedBtn.addEventListener("click", () => deleteWithConfirm([...selectedIds]));

// shared by the trash can (one id) and "Delete selected" (several ids)
async function deleteWithConfirm(ids) {
    const message = ids.length === 1 ? t("home.confirmDeleteOne") : t("home.confirmDeleteMany", { count: ids.length });
    if (!confirm(message)) return;

    try {
        await deleteTemplates(ids);
        forgetThumbnails(ids);
        ids.forEach((id) => selectedIds.delete(id));
        await showHomepage();
        if (isEditing && currentTemplates.length === 0) setEditMode(false);
        updateToolbar();
    } catch (error) {
        console.error(error);
        alert(t("home.deleteFailed"));
    }
}

// drag and drop, starting from the handle
templatesList.addEventListener("pointerdown", (event) => {
    const handle = event.target.closest(".drag-handle");
    if (!handle || !isEditing) return;

    event.preventDefault();
    draggedCard = handle.closest(".template-card");
    draggedCard.classList.add("dragging");

    // Listen on the whole document, so the drag keeps working
    // even when the finger moves outside the list
    document.addEventListener("pointermove", onDragMove);
    document.addEventListener("pointerup", onDragEnd);
    document.addEventListener("pointercancel", onDragEnd);
    lastPointerY = event.clientY;
    autoScrollFrame = requestAnimationFrame(autoScroll);
});

function onDragMove(event) {
    lastPointerY = event.clientY;
    moveDraggedCard();
}

//Puts the dragged card where the finger is
function moveDraggedCard() {
    const otherCards = [...templatesList.querySelectorAll(".template-card:not(.dragging)")];

    //the first card whose middle is below the finger is where we insert before
    const nextCard = otherCards.find((card) => {
        const box = card.getBoundingClientRect();
        return lastPointerY < box.top + box.height / 2;
    });

    if (nextCard) {
        templatesList.insertBefore(draggedCard, nextCard);
    } else {
        templatesList.append(draggedCard); // below every card: move to the end
    }
}

//Scrolls the page while the finger is near the top or bottom edge
function autoScroll() {
    const edge = 80; //distance from the edge (px) where scrolling starts
    const maxSpeed = 12; //pixels per frame at the very edge
    let speed = 0;

    if (lastPointerY < edge) {
        speed = -maxSpeed * (1 - lastPointerY / edge);
    } else if (lastPointerY > window.innerHeight - edge) {
        speed = maxSpeed * (1 - (window.innerHeight - lastPointerY) / edge);
    }

    if (speed !== 0) {
        window.scrollBy(0, speed);
        moveDraggedCard(); //the cards moved under the finger, so re-place dragged one
    }

    autoScrollFrame = requestAnimationFrame(autoScroll);
}

async function onDragEnd() {
    document.removeEventListener("pointermove", onDragMove);
    document.removeEventListener("pointerup", onDragEnd);
    document.removeEventListener("pointercancel", onDragEnd);

    cancelAnimationFrame(autoScrollFrame);

    draggedCard.classList.remove("dragging");
    draggedCard = null;

    // Read the new order from the page and rebuild the array to match
    const newOrderIds = [...templatesList.children].map((card) => Number(card.dataset.id));
    currentTemplates = newOrderIds.map((id) => currentTemplates.find((template) => template.id === id));

    try {
        await saveTemplateOrder(newOrderIds);
    } catch (error) {
        console.error(error);
        alert(t("home.orderFailed"));
    }
}

//Sorted by saved order; new templates (no order yet) go on top, newest first
async function getSavedTemplates() {
    const [templates, order] = await Promise.all([getAllTemplates(), getTemplateOrder()]);
    await addDisplayNames(templates);

    const sortKey = (template) => {
        const position = order.indexOf(template.id);
        return position === -1 ? -template.createdAt : position;
    };

    return templates.sort((a, b) => sortKey(a) - sortKey(b));
}

//Draws one card per template
function renderTemplateList(templates) {
    templatesList.innerHTML = "";

    for (const template of templates) {
        const card = templateItem.content.cloneNode(true);
        translate(card);
        const checkbox = card.querySelector(".select-template");

        card.querySelector(".template-card").dataset.id = template.id;
        card.querySelector(".template-name").textContent = template.displayName;
        // card.querySelector(".template-link").href = `/form.html?id=${template.id}`;
        card.querySelector(".template-link").href = `${import.meta.env.BASE_URL}form.html?id=${template.id}`;

        checkbox.checked = selectedIds.has(template.id);
        checkbox.setAttribute("aria-label", t("home.select", { name: template.displayName }));

        const thumbnailBox = card.querySelector(".template-thumbnail");
        templatesList.append(card);
        showThumbnail(thumbnailBox, template);
    }
}

async function showHomepage() {
    currentTemplates = await getSavedTemplates();
    const hasTemplates = currentTemplates.length > 0;

    emptyState.hidden = hasTemplates;
    templatesView.hidden = !hasTemplates;
    topActions.hidden = !hasTemplates;

    if (hasTemplates) {
        applySearch();
    }
}

// Opens the tutorial modal from the question button
function setupTutorial(){
    const tutorialDialog = document.getElementById("tutorialDialog");
    const closeTutorialBtn = tutorialDialog.querySelector(".closeTutorialBtn");

    const tutorialOpeners = document.querySelectorAll("#tutorialBtn, #howToBtn");
    tutorialOpeners.forEach((opener) => opener.addEventListener("click", () => tutorialDialog.showModal()));
    closeTutorialBtn.addEventListener("click", () => tutorialDialog.close());

    tutorialDialog.addEventListener("click", (event) => {
        const rect = tutorialDialog.getBoundingClientRect();
        const clickedOutside =
            event.clientX < rect.left || event.clientX > rect.right ||
            event.clientY < rect.top || event.clientY > rect.bottom;
        if (clickedOutside) tutorialDialog.close();
    });
}


if (navigator.storage?.persist) {
    navigator.storage.persist();
}

setupTutorial();
showHomepage();