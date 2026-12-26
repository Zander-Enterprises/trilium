import appContext, { type CommandNames } from "../../components/app_context";
import type FNote from "../../entities/fnote";
import date_notes from "../../services/date_notes";
import { t } from "../../services/i18n";
import toast from "../../services/toast";
import { launchCustomNoteLauncher } from "./GenericButtons";

/**
 * Does what a click on the button of a launcher does, for a place that has no button for it. A note
 * that is not a launcher opens itself.
 */
export async function launchLauncher(note: FNote, e: MouseEvent | KeyboardEvent) {
    if (note.type !== "launcher") {
        await launchCustomNoteLauncher(e, {
            launcherNote: note,
            getTargetNoteId: () => note.noteId,
            getOpenMode: () => note.getLabelValue("bookmarkOpenMode")
        });
        return;
    }

    switch (note.getLabelValue("launcherType")) {
        case "command": {
            const command = note.getLabelValue("command");
            if (command) await appContext.triggerCommand(command as CommandNames);
            break;
        }
        case "note":
            await launchCustomNoteLauncher(e, {
                launcherNote: note,
                getTargetNoteId: getLauncherTarget,
                getHoistedNoteId: () => note.getRelationValue("hoistedNote")
            });
            break;
        case "script":
            await executeLauncherScript(note);
            break;
        case "builtinWidget":
            if (note.getLabelValue("builtinWidget") === "todayInJournal") {
                await launchCustomNoteLauncher(e, {
                    launcherNote: note,
                    getTargetNoteId: async () => (await date_notes.getTodayNote())?.noteId ?? null
                });
            }
            break;
    }
}

/** The note that a launcher of the type `note` opens. */
export function getLauncherTarget(launcherNote: FNote) {
    const targetNoteId = launcherNote.getRelationValue("target");
    if (!targetNoteId) {
        toast.showError(t("note_launcher.this_launcher_doesnt_define_target_note"));
        return null;
    }
    return targetNoteId;
}

/** Runs the script of a launcher of the type `script`. */
export async function executeLauncherScript(launcherNote: FNote) {
    if (launcherNote.isLabelTruthy("scriptInLauncherContent")) {
        await launcherNote.executeScript();
        return;
    }
    const script = await launcherNote.getRelationTarget("script");
    await script?.executeScript();
}
