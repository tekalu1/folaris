import { expect, it } from 'vitest'
import { currentLanguage } from './index'
it('always uses English', () => expect(currentLanguage()).toBe('en'))
