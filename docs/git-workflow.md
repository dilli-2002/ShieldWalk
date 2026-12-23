# Git Workflow and Commit Conventions

## Branching Rule

Create branches from the latest `main`.

```bash
git checkout main
git pull origin main
git checkout -b <branch-name>
```

## Branch Naming Convention

Use the acceptance criteria code and the full acceptance criteria name in the branch name when the work maps to a specific AC.

### Pattern

```text
<type>/ac-<code>-<full-ac-name>
```

### Examples

```text
feat/ac-1.1.1-preference-controls-are-available-for-four-dimensions
feat/ac-1.1.2-preferences-persist-within-the-session
feat/ac-1.2.1-at-least-two-distinct-route-options-are-shown
feat/ac-1.2.2-each-route-has-a-comfort-score-for-quick-comparison
fix/ac-2.4.3-mia-can-end-location-sharing-early
test/ac-1.2.1-at-least-two-distinct-route-options-are-shown
```

If the work maps to a specific task instead of the whole AC:

```text
<type>/task-<code>-<full-task-name>
```

### Examples

```text
feat/task-1.1.1.t1-build-preferencepanel-vue
feat/task-1.2.1.t3-build-routelist-vue-component
```

For setup, tooling, or repository-wide work:

```text
chore/bootstrap-vue3
docs/readme-and-git-workflow
chore/eslint-prettier-setup
```

## When to Use Each Prefix

### feat

Use for new functionality.

Examples:
- adding a route list
- building a new Lambda
- adding a comfort score explainer modal

### fix

Use for bug fixes.

Examples:
- fixing broken API calls
- correcting score calculation logic
- fixing map rendering issues

### chore

Use for non-feature maintenance and setup.

Examples:
- scaffolding Vue 3
- configuring ESLint and Prettier
- updating dependencies
- setting up project tooling

### docs

Use for documentation only.

Examples:
- updating README
- writing workflow notes
- documenting setup steps

### test

Use for adding or improving tests.

Examples:
- adding Vitest coverage
- writing API tests
- adding component tests

### refactor

Use for internal cleanup without changing behaviour.

Examples:
- splitting a large component
- extracting utility functions
- reorganising store logic

## Commit Message Convention

Use conventional commits.

### Pattern

```text
type(scope): short summary
```

### Commit scope rule

For commit messages, do not use the full AC name in the scope.

Use one of these:
- a simple technical scope like `frontend`, `backend`, `api`, `readme`
- or just the AC code by itself if you really want AC traceability

### Good examples

```text
feat(frontend): add preference sliders
feat(api): return scored route options
fix(frontend): handle expired sharing session gracefully
test(frontend): add route list rendering tests
docs(readme): add project setup and git workflow guide
chore(frontend): scaffold Vue 3 app with Vite, Router, Pinia, ESLint and Prettier
```

### AC-traceable examples

```text
feat(ac-1.1.1): add slider-based preference panel
feat(ac-1.2.1): render route comparison cards
fix(ac-2.4.3): handle expired session gracefully
```

## Recommended Commit Practice

Keep commits:
- small
- focused
- easy to review
- tied to one clear change

Good:
- one commit for Vue project setup
- one commit for README changes
- one commit for a specific AC implementation

Avoid:
- mixing unrelated frontend, backend, and docs changes in one commit
- very large commits with unclear scope

## Pull Request Rules

- Do not push feature work directly to `main`
- Open a PR for normal implementation work
- Reference the AC code and full AC name in the branch and PR title where relevant
- Keep PRs focused and reviewable
- Make sure linting and tests pass before requesting review

### Example PR Titles

```text
AC 1.1.1 - Preference controls are available for four dimensions
AC 1.2.1 - At least two distinct route options are shown
Task 1.2.1.T3 - Build RouteList.vue component
Chore - Bootstrap Vue 3 frontend
```

## Suggested Workflow

### For normal feature work

```bash
git checkout main
git pull origin main
git checkout -b feat/ac-1.1.1-preference-controls-are-available-for-four-dimensions
```

Work on the change, then:

```bash
git add .
git commit -m "feat(frontend): add slider-based preference panel"
git push origin feat/ac-1.1.1-preference-controls-are-available-for-four-dimensions
```

Then open a pull request.

### For setup work

```bash
git checkout main
git pull origin main
git checkout -b chore/bootstrap-vue3
git add .
git commit -m "chore(frontend): scaffold Vue 3 app with Vite, Router, Pinia, ESLint and Prettier"
git push origin chore/bootstrap-vue3
```

## For This Repository Right Now

Recommended initial commits:

### Vue setup

```text
chore(frontend): scaffold Vue 3 app with Vite, Router, Pinia, ESLint and Prettier
```

### Documentation

```text
docs: add README and git workflow guide
```

## Main Rule

Use the AC code and full AC name in the branch name.

Do not use the full AC name inside the commit scope.
