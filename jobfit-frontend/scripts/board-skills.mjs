// Local stdin / stdout only. Use exactly the same recognizer as the skill evidence panel.
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { compareJobSkills } from '../src/skills.ts'

const dictionary = JSON.parse(
  readFileSync(new URL('../../jobfit-backend/src/main/resources/skills.json', import.meta.url), 'utf8'),
)
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const { duties, requirements, title } = JSON.parse(line.trim())
  const { mentions } = compareJobSkills({ duties, requirements }, [], dictionary)
  const fields = (field) =>
    mentions.filter((m) => m.quotes.some((q) => q.field === field)).map((m) => m.label)
  const heading = compareJobSkills({ duties: title, requirements: '' }, [], dictionary)
  const tags = [fields('任职要求'), fields('岗位职责'), heading.mentions.map((m) => m.label)]
  if (!process.stdout.write(JSON.stringify(tags) + '\n')) await once(process.stdout, 'drain')
}
