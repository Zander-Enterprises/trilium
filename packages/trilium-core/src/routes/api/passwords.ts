import type { Request } from "../../http_interface";
import {
    deleteAllPasswords, deletePasswordItem, getPasswordItems, savePasswordItems
} from "../../services/passwords.js";

function getItems() {
    return { items: getPasswordItems() };
}

function saveItems(req: Request) {
    savePasswordItems(req.body?.items);
}

function deleteItem(req: Request<{ id: string }>) {
    deletePasswordItem(req.params.id);
}

function deleteAll() {
    deleteAllPasswords();
}

export default { getItems, saveItems, deleteItem, deleteAll };
