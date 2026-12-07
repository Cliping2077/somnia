# tasklet

A tiny task list library.

```js
import { createTask, completeTask, formatTask } from './src/index.js'
const t = createTask({ title: 'Write release notes', due: '2026-12-07' })
console.log(formatTask(completeTask(t)))
```
