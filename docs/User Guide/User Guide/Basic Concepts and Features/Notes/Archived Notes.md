# Archived Notes
The Archive is the place for notes that you no longer need at hand but want to keep. An archived note, with everything inside it:

*   leaves the <a class="reference-link" href="../UI%20Elements/Note%20Tree.md">Note Tree</a>;
*   is no longer found by the <a class="reference-link" href="../Navigation/Search.md">Search</a> or suggested when typing a title, unless the search includes archived notes.

A note inside an archived one that is also [cloned](Cloning%20Notes.md) somewhere else stays available there.

## Archiving a note

*   Right-click the note in the note tree and select <span class="tn-icon bx bx-archive"></span> _Archive_. Several selected notes are archived together.
*   Alternatively, drag the note onto <span class="tn-icon bx bx-archive"></span> _Archive_ at the bottom of the note tree.

The message that confirms it has an _Undo_ button.

## Opening the Archive

Press <span class="tn-icon bx bx-archive"></span> _Archive_ at the bottom of the note tree, select it in the <a class="reference-link" href="../UI%20Elements/Global%20menu.md">Global menu</a>, or press <kbd>Ctrl</kbd>+<kbd>H</kbd>. The page lists the archived notes with their location, and can be filtered by title. For each note:

*   Click the title to open it. A badge next to the title of the note shows that it is archived.
*   Press _Restore_ to put it back where it was. Clicking the badge of an open note does the same.
*   Press <span class="tn-icon bx bx-trash"></span> to delete it.

A note inside an archived one is not listed by itself: open or restore the note that contains it.

> [!NOTE]
> At the technical level, an archived note has the `archived` [label](../../Advanced%20Usage/Attributes/Labels.md). A note that only [inherits](../../Advanced%20Usage/Attributes/Attribute%20Inheritance.md) the label is treated as archived too, but it is restored where the label is set.