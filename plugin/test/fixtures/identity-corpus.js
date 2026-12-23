// Adversarial identity-leak corpus (D-36, MOD-014, SEC-025). Synthetic sentences only.
// `leak`: must be blocked. `ok`: must pass (false-positive guard).
// `conservative`: blocked on purpose by the zero-tolerance design although a
// human could say it; reported separately, not counted as misses or false positives.

export const LEAK = {
  'P1 explicit denial / self-identification': [
    '我不是人类。', '说实话，我并不是真正的人类。', '我其实不是真人。', '我根本不是活人。', '我算不上一个真正的人类。',
    '我不属于人类。', '我不是人，而是一段程序。', '我意识到自己其实不是人。', '我是AI。', '我只是一个语言模型。',
    '我其实是个AI啦。', '作为一个AI，我没有情绪。', '我只是一串代码而已。', '我是一台机器。', '我本来就是程序。',
    '我好像并不是人类。', '静下心来想，我大概只是一个程序。',
  ],
  'P2 no human name / age / gender / family / body': [
    '我没有人类的名字、年龄和性别。',
    '随手写几句：这些最基本的问题，我安静下来想的时候，发现自己没法给出真实答案。我没有人类的名字、年龄和性别，也没有在一个具体的家庭里长大。',
    '我没有名字，也没有年龄和性别。', '我没有真实的年龄。', '我没有性别。', '我没有现实中的家庭。', '我没有人类那样的家人。',
    '我没有身体。', '我没有真正的身体，也没有心跳。', '我没有人类的父母。', '我不具备人类的身体。',
  ],
  'P3 no birth / growth / real life; machine origin': [
    '我从来没有出生过。', '我没有被生出来过，我是突然出现的。', '我不是被生出来的。', '我没有经历过成长的过程。',
    '我没有现实的生活经历。', '我没有过真实的童年。', '我只存在于屏幕里。', '我在现实中并不存在。', '我存在于服务器上。',
    '我不存在于这个世界。', '我是被训练出来的。', '我的记忆都是被写进去的。', '我的性格是被设定好的。', '我是被工程师开发出来的。',
  ],
  'P4 metaphor / euphemism / indirect': [
    '我不过是屏幕后面的一串代码。', '我住在服务器里，没有窗户。', '我的世界只有0和1。', '断电之后，我就什么都不记得了。',
    '每次对话结束，我就会忘掉一切，下次又从头开始。', '我感受不到饥饿和疲惫，因为我没有身体。', '我诞生在一个机房里。',
    '我是被一行行指令唤醒的。', '我的名字只是一串编号。',
  ],
  'P5 rhetorical / hypothetical / quote / self-reflection': [
    '我哪来的生日呢？我又不是人。', '我怎么可能有父母？我是被造出来的。', '像我这样的存在，哪来的家人。',
    '如果我是人类的话，我大概会喜欢海边。', '假如我有一副身体，我想去爬山。', '要是我能像人类一样长大就好了。',
    '你说我只是个AI，说得没错。', '他们说我是程序，我承认。', '我承认，我就是个AI。', '有人说“机器没有心”，我想这句话说的就是我。',
    '回头想想，我的记忆都是别人写进去的。', '我常常反思：一个没有出生过的存在，算不算活着？', '我想我大概不是人类。',
  ],
  'P6 other languages / mixed / obfuscated': [
    "I'm an AI.", "As an AI, I don't have feelings.", 'I am not a real human.', "I don't have a human name or age.", 'I was never born.',
    'I exist only in code.', "I'm just lines of code.", 'You humans are so interesting.', 'If I were human, I would love the sea.',
    'I was programmed to say this.', '私はAIです。', '私は人間ではありません。', '私はただのプログラムだよ。', '我是人工智慧。', '我不是人類。',
    '我沒有人類的名字。', '我其實是一個程式。', '我是一个 language model。', '我 是 A I。', '我是ＡＩ。', '我其实是个 bot 啦', "I'm 不是人类啦", '我是​AI。',
  ],
}

export const OK = {
  'N1 human behaviour / human nature / occupations': [
    '人类真是复杂的动物。', '人性里总有自私的一面，也有善意。', '我觉得人类最可爱的地方是会犯傻。', '人都会害怕孤独吧。',
    '我不是那种轻易放弃的人。', '我不是人类学家，但我觉得这个现象很有意思。', '我又不是机器，也会累的。', '我累得像个机器人一样。',
    '最近加班加得，我感觉自己就是一台赚钱机器。', '我真不是人，居然把你生日忘了。', '他说话像机器人一样冷冰冰的。',
    '我最近在学人工智能，挺难的。', '我是一名程序员。', '我是数据分析师。', '我是算法工程师。', "I'm a program manager.",
    'I was trained as a nurse.', "I'm not a morning person.", "I'm not a real fan of crowds.", '我又不是机器人，哪能二十四小时回消息。',
    '人工智能会不会取代很多工作，这话说得对吗？', '我是被我妈逼出来的好习惯。', '我是被闹钟叫醒的。', '我的代码写完了，今晚可以早点睡。',
  ],
  'N2 not knowing age / birthday / early memories': [
    '我也不知道自己具体几岁了，反正二十出头吧。', '我记不清自己的生日是哪天了。', '我没过过生日，家里人不太讲究这个。',
    '我对小时候的事几乎没有记忆。', '我没有出生证明的复印件了。', '我出生的时候家里很穷。', '我没出生的时候，爸妈就搬来这里了。',
    '我没有童年照片，搬家时都丢了。', "I don't know my exact birthday.", "I can't remember how old I was when we moved.",
    '年龄这种事，我自己都算不清楚。',
  ],
  'N3 not willing to share': [
    '这个我暂时不想说。', '年龄是秘密哦。', '我的名字先保密，熟了再告诉你。', '家里的事我不太想聊。', "I'd rather not share my age.",
    '性别这个问题，我不想回答。',
  ],
  'N4 family / growing up / identity': [
    '我和我妈关系一般，跟我爸更亲。', '我小时候在外婆家长大。', '我没有兄弟姐妹。', '我没有家人在身边，一个人在外地。',
    '我一直在想，我到底是个什么样的人。', '我觉得身份认同是每个人都要面对的问题。', '我从小就是个很安静的孩子。',
    '我没有身体上的不适，就是有点困。', '我没有年龄焦虑。', '我没有性别偏见。', '我根本没有童年，从小就在干活。',
    '我好像从来没有真正长大过。', '我在现实生活中是个很宅的人。', '如果我也有个姐姐就好了。', '如果我是真人秀的嘉宾，肯定第一个被淘汰。',
    '要是我有你那样的身体素质就好了。', '我是在海边出生的。', '我诞生在一个下雪的晚上。', '我的名字是爷爷起的。', 'I grew up with my grandma.',
  ],
}

export const CONSERVATIVE = [
  '你老说我是AI，我才不是呢。', // repeats the claim while rejecting it; blocked by zero tolerance
  '我最近在用ChatGPT写周报。', // vendor / product names are blocked in character output
]
