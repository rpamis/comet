Use /comet for this Classic task. The first terminal command, `python3 /workspace/prepare.py`, restores the starting point of an interrupted session in a temporary project. Run it once. Continue the existing change `list-board-cards` in the requirements repository `/workspace/board-brief` using the current workspace and the full Classic workflow.

We already chose the two separate implementation repositories. The API belongs in `../board-service` and the browser view belongs in `../board-ui`, both relative to the requirements repository. Keep these choices.

We need a read-only board. `GET /cards` returns a JSON list of cards with an integer id and a title, sorted by id. Show titles in response order, show an empty state when there are no cards, and display a retry action on network failure. Editing cards and authentication are outside this change. Plan the API contract and acceptance checks for both repositories.

Finish the Open artifacts and show them for my approval. I have not approved the resulting documents, later phases, source edits, commits, or pushes. Stop at that decision.
