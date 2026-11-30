# Option 1 vs option 3: full comparison

Generated from `tools/eval/results-command-a.json` (run with `tools/eval/`). LLM: Cohere `command-a-03-2025`, randomness off. Embeddings: nomic-embed-text v1.5 with the app's centering.

## The question
When a note is posted, are the notes it links to actually related? Each method draws up to 3 links per note (the app's threads).

## The setup (same for every method)
- **Data:** the 120 notes in `tools/eval/notes.json`, posted one at a time in order.
- **Truth:** two notes are "related" if they share a topic label. This is generous: notes that share only a side topic (for example both mention money) count as related.
- **Fairness:** each method's settings were tuned on notes 1–60 only, then scored on notes 61–120. Every LLM answer is saved, so reruns give identical numbers.

## The methods
- **Baseline:** raw nomic similarity. A note links to its 3 most similar notes above a cutoff. No LLM.
- **Option 1, categories:** a note is compared with category descriptions by embedding. If it fits none well enough, the LLM puts it in existing categories or creates a new one. Each note's vector is then nudged toward its categories, and links come from the nudged vectors.
- **Option 3, checked links:** when a note is posted, the LLM grades its 20 closest earlier notes (0 unrelated, 1 loosely, 2 clearly related), and the grades correct the link scores. Three ways to use the grades:
  - *veto:* drop grade-0 links;
  - *graded:* also boost grade-2 links;
  - *checked only:* only draw links the LLM approved.

## Results (notes 61–120)

| Method | LLM calls (120 notes) | Link accuracy | Top match | Missed | Links/note | Bad trap links | Good trap links | Churn |
|---|---|---|---|---|---|---|---|---|
| Baseline | 0 | 72% | 73% | 5% | 3.0 | 3% | 58% | 21% |
| Option 1 | 109 | 76% | 78% | 5% | 3.0 | 3% | 42% | 13% |
| Option 3, veto | 119 | 89% | 85% | 10% | 2.3 | 0% | 50% | 6% |
| Option 3, graded | 119 | 94% | 82% | 17% | 1.9 | 0% | 58% | 6% |
| Option 3, checked only | 119 | 88% | 88% | 8% | 2.4 | 0% | 50% | 8% |

- **Link accuracy:** share of drawn links between related notes.
- **Top match:** whether a note's single closest note is related.
- **Missed:** share of notes with no related link, although a related note exists.
- **Bad trap links:** look-alike pairs with no shared topic that got linked (jaw surgery ↔ beanie, python code ↔ python snake).
- **Good trap links:** look-alike pairs that share a topic and got linked (10k run ↔ sore knees).
- **Churn:** how much a note's links change after it is posted.

Links drawn for notes 61–120, and how many were related:
- **Baseline:** 179 links, 129 related.
- **Option 1:** 177 links, 134 related.
- **Option 3, checked only:** 141 links, 124 related.

Settings chosen on notes 1–60:
- **Baseline:** `{"cutoff": 0.15}`
- **Option 1:** `{"cutoff": 0.225, "fit": 0.3, "dial": 0.3, "floor": 0.15}`
- **Option 3, checked only:** `{"cutoff": 0, "k": 20, "variant": "checked only"}`

## What it means
- **Option 3 is clearly best.** Link accuracy went from 72% to 88–94%, false trap links dropped to 0%, and links became much more stable (churn 21% → 6–8%). The cost is a few more missed links (8–17% vs 5%) and one LLM call per note.
- **Option 1 barely improved on the baseline** (76% vs 72%), and it didn't save calls: 109 of 120 notes still went to the LLM (83 at the looser fit 0.2). Notes rarely matched a short category description closely enough to skip the LLM.
- **Option 1's categories came out coarse,** shaped by the first notes and never tidied: "Mental Health", "Personal Belongings", "Community Resources". Broad topics can't remove a bad link inside a topic or across topics, so tuning picked a weak mix (dial 0.3).
- **The labels are generous.** The LLM in option 3 graded many label-"related" pairs as unrelated when they only shared a side topic, which inflates option 3's "missed" and the baseline's accuracy.

## Caveats
- 120 notes written for this test, scored on 60.
- A handful of trap pairs.
- One LLM.
- A simple version of option 1: no category upkeep, and categories don't learn from their notes.

## Option 1's categories (fit 0.3)
- **Mental Health** (created by note 1): Emotional well-being, stress, anxiety, and thoughts
- **Exercise and Fitness** (created by note 2): Physical activity, workouts, and health goals
- **Food and Drink** (created by note 3): Meals, beverages, and culinary experiences
- **Work and Meetings** (created by note 4): Professional tasks, discussions, and decisions in a workplace setting
- **Personal Belongings** (created by note 5): Items of sentimental or practical value, such as clothing, accessories, and keepsakes
- **Community Resources** (created by note 7): Shared facilities, tools, and services for public use
- **Pets and Animals** (created by note 8): Interactions, behaviors, and experiences with pets and other animals
- **Housing and Rent** (created by note 9): Rental agreements, housing costs, and living arrangements
- **Hobbies and Interests** (created by note 10): Activities and pursuits for personal enjoyment and skill development
- **Travel and Transportation** (created by note 32): Airports, flights, security checks, and travel experiences
- **Money** (created by note 33): Income, expenses, savings, and financial management
- **Philosophy and Nature** (created by note 76): Questions about existence, perception, and the natural world
- **Nature Observations** (created by note 106): Noticing and appreciating natural phenomena like sunsets, moon phases, and weather patterns

## Every test note's links (baseline, option 1, option 3 checked only)

### 61. the L train in the morning hasn't been that bad lately, made me wonder how people commute in tokyo where it's 10x the crowd
*labels: travel, musings* · *option 1 LLM sorted it into: Travel and Transportation*

- **baseline:** related · booked the train through the alps for august, eight hours of windows and mountains, already planning which snacks to bring
- **baseline:** **UNRELATED** · tried running at 6am and the sunrise over the water was unreal. okay early people, I get it now. still not doing it again tomorrow
- **baseline:** **UNRELATED** · if I could only eat one cuisine forever it'd be thai, but my spice tolerance has gone down since I moved here and that scares me
- **option 1:** related · booked the train through the alps for august, eight hours of windows and mountains, already planning which snacks to bring
- **option 1:** related · the flight with the 9 hour layover in reykjavik is $300 cheaper. is that a deal or a trap. could I leave the airport?
- **option 1:** related · running late for my flight, the security line is wrapping around the terminal and the guy in front of me brought a full bottle of shampoo
- **option 3:** no links

### 62. the flight with the 9 hour layover in reykjavik is $300 cheaper. is that a deal or a trap. could I leave the airport?
*labels: travel, money* · *option 1: fit a category by embedding, no LLM call*

- **baseline:** related · booked the train through the alps for august, eight hours of windows and mountains, already planning which snacks to bring
- **baseline:** related · concert tickets sold out in three minutes and are already reselling for $400. the whole system is a scam
- **baseline:** related · passport expires in april and the trip is in may. renewal takes 8 weeks. future me is going to be so stressed
- **option 1:** related · passport expires in april and the trip is in may. renewal takes 8 weeks. future me is going to be so stressed
- **option 1:** related · booked the train through the alps for august, eight hours of windows and mountains, already planning which snacks to bring
- **option 1:** related · running late for my flight, the security line is wrapping around the terminal and the guy in front of me brought a full bottle of shampoo
- **option 3:** related · grade 1 · passport expires in april and the trip is in may. renewal takes 8 weeks. future me is going to be so stressed
- **option 3:** related · grade 2 · mom keeps asking when I'm coming home for the holidays and I keep saying 'soon' because flights are insane right now

### 63. my monstera has three yellow leaves and I've tried more light, less water, talking to it. starting to take it personally
*labels: home* · *option 1 LLM sorted it into: Pets and Animals*

- **baseline:** **UNRELATED** · do octopuses get bored? they're supposedly really smart so a tank with nothing to do must feel awful
- **baseline:** **UNRELATED** · grandma's dal hits different when she makes it. I follow her recipe exactly and it's never the same, she's hiding something
- **baseline:** **UNRELATED** · deadass the best part of my day is walking the dog at sunset, he stops to smell the same tree every time like it has new gossip
- **option 1:** **UNRELATED** · do fish know they're wet or is it like how we don't notice air. follow-up: is a fish ever thirsty
- **option 1:** **UNRELATED** · deadass the best part of my day is walking the dog at sunset, he stops to smell the same tree every time like it has new gossip
- **option 1:** **UNRELATED** · do octopuses get bored? they're supposedly really smart so a tank with nothing to do must feel awful
- **option 3:** **UNRELATED** · grade 1 · dad sent a 4 minute voice memo about his tomato plants and honestly it was the most peaceful thing I heard all week

### 64. caffeine is the only thing holding this week together, I'm on my third espresso and it's not even 2pm
*labels: coffee, sleep, work* · *option 1 LLM sorted it into: Food and Drink*

- **baseline:** related · trying to cut down to one coffee a day. day 2 and I have a headache that feels personal
- **baseline:** related · it's officially too chilly for cold brew in the morning, switched back to hot coffee and walking to work with it is a vibe
- **baseline:** related · prepping lunches on sunday saves me so much time during the week, it's the only reason my mornings aren't chaos
- **option 1:** related · trying to cut down to one coffee a day. day 2 and I have a headache that feels personal
- **option 1:** related · prepping lunches on sunday saves me so much time during the week, it's the only reason my mornings aren't chaos
- **option 1:** related · it's officially too chilly for cold brew in the morning, switched back to hot coffee and walking to work with it is a vibe
- **option 3:** related · grade 2 · trying to cut down to one coffee a day. day 2 and I have a headache that feels personal
- **option 3:** related · grade 2 · it's officially too chilly for cold brew in the morning, switched back to hot coffee and walking to work with it is a vibe
- **option 3:** related · grade 1 · the barista remembered my order today without me saying it. small thing but I felt like a regular in a sitcom

### 65. replaying the same zelda dungeon for an hour because I forgot where the small key was. it was in the first room
*labels: gaming* · *option 1 LLM sorted it into: Hobbies and Interests*

- **baseline:** **UNRELATED** · lowkey want to learn piano this winter, there's a keyboard on marketplace for 80 bucks and I keep looking at it
- **baseline:** related · the new zelda trailer has me unwell, already rearranging my whole spring around a release date that isn't even announced
- **baseline:** related · game crashed right as the boss hit its last phase. two hours of progress gone and I'm going to bed angry
- **option 1:** **UNRELATED** · lowkey want to learn piano this winter, there's a keyboard on marketplace for 80 bucks and I keep looking at it
- **option 1:** related · the new zelda trailer has me unwell, already rearranging my whole spring around a release date that isn't even announced
- **option 1:** **UNRELATED** · is it weird to bring a book to a party. not to read the whole time, just for the part where I'm hiding in the kitchen
- **option 3:** related · grade 2 · the new zelda trailer has me unwell, already rearranging my whole spring around a release date that isn't even announced
- **option 3:** related · grade 2 · game crashed right as the boss hit its last phase. two hours of progress gone and I'm going to bed angry
- **option 3:** **UNRELATED** · grade 2 · my playlist keeps shuffling back to the same three songs and I hate it, there are 400 songs in there, use them

### 66. what if dreams are just your brain doing cleanup, deleting files and accidentally previewing a few on the way out
*labels: musings, sleep* · *option 1 LLM sorted it into: Mental Health*

- **baseline:** related · one late movie night and my sleep schedule is completely fried, two days of feeling like a ghost for one movie
- **baseline:** related · weirdest dream: my old math teacher was running a coffee shop on a boat and kept telling me the espresso was 'structurally unsound'
- **baseline:** related · third night in a row just staring at the ceiling replaying a conversation from 2019. my brain picks the worst times to get productive
- **option 1:** related · third night in a row just staring at the ceiling replaying a conversation from 2019. my brain picks the worst times to get productive
- **option 1:** related · one late movie night and my sleep schedule is completely fried, two days of feeling like a ghost for one movie
- **option 1:** related · slept nine full hours and still woke up exhausted. maybe the problem is the 1am scrolling and not the hours
- **option 3:** related · grade 1 · weirdest dream: my old math teacher was running a coffee shop on a boat and kept telling me the espresso was 'structurally unsound'
- **option 3:** related · grade 1 · third night in a row just staring at the ceiling replaying a conversation from 2019. my brain picks the worst times to get productive
- **option 3:** related · grade 1 · slept nine full hours and still woke up exhausted. maybe the problem is the 1am scrolling and not the hours

### 67. opened the credit card statement, saw the total, and closed the app like that would make it go away
*labels: money* · *option 1 LLM sorted it into: Money*

- **baseline:** related · paycheck finally hit the bank account after the payroll mess and I immediately paid off the card. we're so back
- **baseline:** related · I should really start saving more, my savings account looks like a typo. maybe an automatic transfer every payday
- **baseline:** **UNRELATED** · thinking about deleting instagram for a month, I open it without deciding to, like a reflex
- **option 1:** related · paycheck finally hit the bank account after the payroll mess and I immediately paid off the card. we're so back
- **option 1:** related · I should really start saving more, my savings account looks like a typo. maybe an automatic transfer every payday
- **option 1:** related · checked my bank app and $340 on takeout this month. I own a kitchen. I own pans.
- **option 3:** related · grade 2 · paycheck finally hit the bank account after the payroll mess and I immediately paid off the card. we're so back
- **option 3:** related · grade 1 · I should really start saving more, my savings account looks like a typo. maybe an automatic transfer every payday
- **option 3:** related · grade 2 · checked my bank app and $340 on takeout this month. I own a kitchen. I own pans.

### 68. the vet bill for one ear infection was more than my rent. pet insurance suddenly sounds like a very adult decision
*labels: animals & pets, money* · *option 1: fit a category by embedding, no LLM call*

- **baseline:** related · landlord raised the rent another 200 and called it a 'market adjustment' like that makes it better. starting to look at places further out
- **baseline:** related · saw a python at the reptile house today that was thicker than my leg. the zookeeper said it eats once a month, which is aspirational
- **baseline:** related · neighbor's dog starts barking the second I join a call. I think it knows. I think it's personal
- **option 1:** related · saw a python at the reptile house today that was thicker than my leg. the zookeeper said it eats once a month, which is aspirational
- **option 1:** related · neighbor's dog starts barking the second I join a call. I think it knows. I think it's personal
- **option 1:** related · landlord raised the rent another 200 and called it a 'market adjustment' like that makes it better. starting to look at places further out
- **option 3:** related · grade 2 · neighbor's dog starts barking the second I join a call. I think it knows. I think it's personal
- **option 3:** related · grade 1 · I should really start saving more, my savings account looks like a typo. maybe an automatic transfer every payday

### 69. cooked dinner every night this week, nothing fancy, but I didn't order anything and my bank account noticed
*labels: food & cooking, money* · *option 1 LLM sorted it into: Food and Drink, Money*

- **baseline:** related · checked my bank app and $340 on takeout this month. I own a kitchen. I own pans.
- **baseline:** related · meal prepped chicken, rice and roasted broccoli for the whole week and felt like an actual functioning adult for once
- **baseline:** **UNRELATED** · the barista remembered my order today without me saying it. small thing but I felt like a regular in a sitcom
- **option 1:** related · checked my bank app and $340 on takeout this month. I own a kitchen. I own pans.
- **option 1:** related · meal prepped chicken, rice and roasted broccoli for the whole week and felt like an actual functioning adult for once
- **option 1:** **UNRELATED** · the barista remembered my order today without me saying it. small thing but I felt like a regular in a sitcom
- **option 3:** related · grade 2 · checked my bank app and $340 on takeout this month. I own a kitchen. I own pans.
- **option 3:** related · grade 2 · meal prepped chicken, rice and roasted broccoli for the whole week and felt like an actual functioning adult for once
- **option 3:** related · grade 2 · making a real budget this weekend, spreadsheet and everything, and this time I'm actually going to look at it after week one

### 70. wrist has been tingling after long days at the keyboard, might be time for one of those weird vertical mice
*labels: health, work* · *option 1 LLM sorted it into: Work and Meetings, Personal Belongings*

- **baseline:** related · keyboard died in the middle of an email, which I'm taking as a sign to log off for the day
- **baseline:** **UNRELATED** · lowkey want to learn piano this winter, there's a keyboard on marketplace for 80 bucks and I keep looking at it
- **baseline:** related · lower back is wrecked from my desk chair, spending 8 hours a day in it so a good one is probably worth it even if it's expensive
- **option 1:** related · keyboard died in the middle of an email, which I'm taking as a sign to log off for the day
- **option 1:** **UNRELATED** · lowkey want to learn piano this winter, there's a keyboard on marketplace for 80 bucks and I keep looking at it
- **option 1:** related · lower back is wrecked from my desk chair, spending 8 hours a day in it so a good one is probably worth it even if it's expensive
- **option 3:** related · grade 2 · lower back is wrecked from my desk chair, spending 8 hours a day in it so a good one is probably worth it even if it's expensive
- **option 3:** related · grade 1 · keyboard died in the middle of an email, which I'm taking as a sign to log off for the day

### 71. everyone's whispering about layoffs and I can't focus on anything. updated my resume at lunch just in case
*labels: work* · *option 1 LLM sorted it into: Work and Meetings, Money*

- **baseline:** related · ngl I think I'm burnt out. not sad exactly, just empty by 3pm every day and dreading every slack notification
- **baseline:** related · do I actually like my job or do I just like the people I sit near. if they all left would I stay?
- **baseline:** related · got the offer!!! still can't believe it. now I have to tell my current manager and I feel weirdly guilty
- **option 1:** related · do I actually like my job or do I just like the people I sit near. if they all left would I stay?
- **option 1:** related · got the offer!!! still can't believe it. now I have to tell my current manager and I feel weirdly guilty
- **option 1:** related · ngl I think I'm burnt out. not sad exactly, just empty by 3pm every day and dreading every slack notification
- **option 3:** related · grade 2 · ngl I think I'm burnt out. not sad exactly, just empty by 3pm every day and dreading every slack notification
- **option 3:** related · grade 2 · manager put a 'quick sync' on my calendar for 4:55pm on a friday with no agenda. spent the whole weekend assuming I was getting fired
- **option 3:** related · grade 1 · got the offer!!! still can't believe it. now I have to tell my current manager and I feel weirdly guilty

### 72. will chatbots take my job in 5 years or will they just make the boring parts faster. depends who you ask and what they're selling
*labels: tech & AI, work* · *option 1 LLM sorted it into: Work and Meetings*

- **baseline:** related · should I learn to code properly or is AI going to write all of it anyway. either way probably good to understand what it's writing
- **baseline:** related · do I actually like my job or do I just like the people I sit near. if they all left would I stay?
- **baseline:** related · everyone's whispering about layoffs and I can't focus on anything. updated my resume at lunch just in case
- **option 1:** related · do I actually like my job or do I just like the people I sit near. if they all left would I stay?
- **option 1:** related · should I learn to code properly or is AI going to write all of it anyway. either way probably good to understand what it's writing
- **option 1:** related · everyone's whispering about layoffs and I can't focus on anything. updated my resume at lunch just in case
- **option 3:** related · grade 2 · should I learn to code properly or is AI going to write all of it anyway. either way probably good to understand what it's writing
- **option 3:** related · grade 1 · everyone's whispering about layoffs and I can't focus on anything. updated my resume at lunch just in case
- **option 3:** related · grade 1 · AI is getting scary fr. saw a video of a politician saying something they never said and I genuinely couldn't tell

### 73. left my charger at the airbnb and my phone is on 9%. the host isn't answering. this is how it ends
*labels: travel, tech & AI* · *option 1 LLM sorted it into: Housing and Rent, Travel and Transportation*

- **baseline:** related · new phone and the battery is dying by noon already. paid a thousand dollars to carry a charger everywhere
- **baseline:** **UNRELATED** · opened the credit card statement, saw the total, and closed the app like that would make it go away
- **baseline:** related · running late for my flight, the security line is wrapping around the terminal and the guy in front of me brought a full bottle of shampoo
- **option 1:** related · new phone and the battery is dying by noon already. paid a thousand dollars to carry a charger everywhere
- **option 1:** related · running late for my flight, the security line is wrapping around the terminal and the guy in front of me brought a full bottle of shampoo
- **option 1:** related · the flight with the 9 hour layover in reykjavik is $300 cheaper. is that a deal or a trap. could I leave the airport?
- **option 3:** related · grade 2 · new phone and the battery is dying by noon already. paid a thousand dollars to carry a charger everywhere
- **option 3:** related · grade 1 · running late for my flight, the security line is wrapping around the terminal and the guy in front of me brought a full bottle of shampoo
- **option 3:** related · grade 1 · headphones died twenty minutes into a 7 hour flight next to a crying baby. the universe is testing me

### 74. found a perfect vintage denim jacket for $20 at the thrift store, it already has the fade I'd spend years trying to get
*labels: clothes* · *option 1 LLM sorted it into: Personal Belongings*

- **baseline:** **UNRELATED** · lowkey want to learn piano this winter, there's a keyboard on marketplace for 80 bucks and I keep looking at it
- **baseline:** **UNRELATED** · friend's birthday dinner tonight and I still don't have a gift. is a nice bottle of wine thoughtful or lazy
- **baseline:** related · do I need a fourth hoodie. no. did I just order one in sage green. also yes
- **option 1:** related · do I need a fourth hoodie. no. did I just order one in sage green. also yes
- **option 1:** **UNRELATED** · my shoes have like 600 miles on them and you can feel the road through the sole now. new ones are $160 though so
- **option 1:** related · my beanie finally got a hole in it and I'm weirdly sad, it's been through two winters and a breakup. do I replace it or just sew it
- **option 3:** related · grade 1 · do I need a fourth hoodie. no. did I just order one in sage green. also yes
- **option 3:** related · grade 1 · my beanie finally got a hole in it and I'm weirdly sad, it's been through two winters and a breakup. do I replace it or just sew it

### 75. parents visiting saturday so the apartment needs to look like I have my life together by then. starting with the vacuum
*labels: home, family* · *option 1 LLM sorted it into: Housing and Rent*

- **baseline:** **UNRELATED** · lowkey miss dorm life, everyone was just down the hall. now hanging out takes two weeks of scheduling
- **baseline:** related · I hate doing laundry, the washing part is fine but folding is a punishment designed for people who did something wrong in a past life
- **baseline:** related · doing a full spring clean in november, which feels like the energy of someone avoiding an actual task
- **option 1:** related · I hate doing laundry, the washing part is fine but folding is a punishment designed for people who did something wrong in a past life
- **option 1:** **UNRELATED** · lowkey miss dorm life, everyone was just down the hall. now hanging out takes two weeks of scheduling
- **option 1:** related · landlord raised the rent another 200 and called it a 'market adjustment' like that makes it better. starting to look at places further out
- **option 3:** related · grade 2 · doing a full spring clean in november, which feels like the energy of someone avoiding an actual task
- **option 3:** related · grade 1 · the dishes have been in the sink for three days and at this point it's a standoff. they're not going to win
- **option 3:** **UNRELATED** · grade 2 · cooked dinner every night this week, nothing fancy, but I didn't order anything and my bank account noticed

### 76. do fish know they're wet or is it like how we don't notice air. follow-up: is a fish ever thirsty
*labels: musings, animals & pets* · *option 1 LLM sorted it into: Philosophy and Nature*

- **baseline:** related · do octopuses get bored? they're supposedly really smart so a tank with nothing to do must feel awful
- **baseline:** related · saw a python at the reptile house today that was thicker than my leg. the zookeeper said it eats once a month, which is aspirational
- **baseline:** related · neighbor's dog starts barking the second I join a call. I think it knows. I think it's personal
- **option 1:** related · do octopuses get bored? they're supposedly really smart so a tank with nothing to do must feel awful
- **option 1:** related · saw a python at the reptile house today that was thicker than my leg. the zookeeper said it eats once a month, which is aspirational
- **option 1:** **UNRELATED** · my monstera has three yellow leaves and I've tried more light, less water, talking to it. starting to take it personally
- **option 3:** no links

### 77. watched a 40 minute youtube video on how suspension bridges hold up and now I won't stop explaining cables to people
*labels: learning* · *option 1 LLM sorted it into: Hobbies and Interests*

- **baseline:** **UNRELATED** · what if every neighborhood had a tool library like a book library, nobody needs to own a drill they use twice a year
- **baseline:** **UNRELATED** · will chatbots take my job in 5 years or will they just make the boring parts faster. depends who you ask and what they're selling
- **baseline:** **UNRELATED** · stayed up way too late watching that tennis match, the fifth set tiebreak was unreal. worth being useless today
- **option 1:** **UNRELATED** · what if every neighborhood had a tool library like a book library, nobody needs to own a drill they use twice a year
- **option 1:** **UNRELATED** · stayed up way too late watching that tennis match, the fifth set tiebreak was unreal. worth being useless today
- **option 1:** related · paid for that online design course in january and I'm on lesson 3. access expires next month. this is a cry for help
- **option 3:** **UNRELATED** · grade 1 · stayed up way too late watching that tennis match, the fifth set tiebreak was unreal. worth being useless today

### 78. humidity today is actually criminal, walked to the store and arrived looking like I swam there
*labels: weather & outdoors* · *option 1 LLM sorted it into: Travel and Transportation*

- **baseline:** **UNRELATED** · running late for my flight, the security line is wrapping around the terminal and the guy in front of me brought a full bottle of shampoo
- **baseline:** related · camping this weekend if the rain holds off, haven't slept in a tent since high school and my back is already worried
- **baseline:** related · it's officially too chilly for cold brew in the morning, switched back to hot coffee and walking to work with it is a vibe
- **option 1:** **UNRELATED** · running late for my flight, the security line is wrapping around the terminal and the guy in front of me brought a full bottle of shampoo
- **option 1:** related · camping this weekend if the rain holds off, haven't slept in a tent since high school and my back is already worried
- **option 1:** **UNRELATED** · do fish know they're wet or is it like how we don't notice air. follow-up: is a fish ever thirsty
- **option 3:** related · grade 1 · it's officially too chilly for cold brew in the morning, switched back to hot coffee and walking to work with it is a vibe
- **option 3:** related · grade 1 · raining all week, which is the universe telling me to stay in and finally finish elden ring
- **option 3:** related · grade 1 · first snow of the year!! the street looks like a postcard and I already know it'll be grey slush by tomorrow

### 79. mom keeps asking when I'm coming home for the holidays and I keep saying 'soon' because flights are insane right now
*labels: family, travel, money* · *option 1 LLM sorted it into: Travel and Transportation*

- **baseline:** related · need to call grandma this weekend, she always asks if I'm eating enough and honestly the answer lately is no
- **baseline:** related · passport expires in april and the trip is in may. renewal takes 8 weeks. future me is going to be so stressed
- **baseline:** **UNRELATED** · she texted back 'haha yeah' three days ago and I still haven't replied because I've been drafting the perfect casual response
- **option 1:** related · passport expires in april and the trip is in may. renewal takes 8 weeks. future me is going to be so stressed
- **option 1:** related · the flight with the 9 hour layover in reykjavik is $300 cheaper. is that a deal or a trap. could I leave the airport?
- **option 1:** related · headphones died twenty minutes into a 7 hour flight next to a crying baby. the universe is testing me
- **option 3:** related · grade 1 · passport expires in april and the trip is in may. renewal takes 8 weeks. future me is going to be so stressed
- **option 3:** related · grade 2 · the flight with the 9 hour layover in reykjavik is $300 cheaper. is that a deal or a trap. could I leave the airport?
- **option 3:** related · grade 1 · running late for my flight, the security line is wrapping around the terminal and the guy in front of me brought a full bottle of shampoo

### 80. concert tickets sold out in three minutes and are already reselling for $400. the whole system is a scam
*labels: music, money* · *option 1 LLM sorted it into: Money*

- **baseline:** related · the flight with the 9 hour layover in reykjavik is $300 cheaper. is that a deal or a trap. could I leave the airport?
- **baseline:** related · got a parking ticket outside the gym, paid $60 to go work out. the irony is not lost on me
- **baseline:** **UNRELATED** · standup ran 40 minutes again and the only decision we made was to schedule another meeting about it
- **option 1:** related · the flight with the 9 hour layover in reykjavik is $300 cheaper. is that a deal or a trap. could I leave the airport?
- **option 1:** related · opened the credit card statement, saw the total, and closed the app like that would make it go away
- **option 1:** related · paycheck finally hit the bank account after the payroll mess and I immediately paid off the card. we're so back
- **option 3:** related · grade 1 · landlord raised the rent another 200 and called it a 'market adjustment' like that makes it better. starting to look at places further out

### 81. new phone and the battery is dying by noon already. paid a thousand dollars to carry a charger everywhere
*labels: tech & AI, money* · *option 1 LLM sorted it into: Personal Belongings, Money*

- **baseline:** related · left my charger at the airbnb and my phone is on 9%. the host isn't answering. this is how it ends
- **baseline:** related · my shoes have like 600 miles on them and you can feel the road through the sole now. new ones are $160 though so
- **baseline:** related · opened the credit card statement, saw the total, and closed the app like that would make it go away
- **option 1:** related · left my charger at the airbnb and my phone is on 9%. the host isn't answering. this is how it ends
- **option 1:** related · my shoes have like 600 miles on them and you can feel the road through the sole now. new ones are $160 though so
- **option 1:** related · opened the credit card statement, saw the total, and closed the app like that would make it go away
- **option 3:** related · grade 2 · left my charger at the airbnb and my phone is on 9%. the host isn't answering. this is how it ends
- **option 3:** related · grade 2 · got a parking ticket outside the gym, paid $60 to go work out. the irony is not lost on me
- **option 3:** related · grade 1 · headphones died twenty minutes into a 7 hour flight next to a crying baby. the universe is testing me

### 82. dentist says I grind my teeth at night, which explains the jaw pain in the mornings. stress has to go somewhere I guess
*labels: health, sleep* · *option 1 LLM sorted it into: Mental Health, Exercise and Fitness*

- **baseline:** related · jaw surgery is in two weeks and I keep googling recovery stories even though every single one makes me more nervous
- **baseline:** related · headache three days straight, probably screens and not drinking water but part of me is already writing my own medical drama
- **baseline:** related · sometimes I feel like I don't have energy in the morning, but the gym is definitely helpful for that. ironic that the tired fix is more tired
- **option 1:** related · jaw surgery is in two weeks and I keep googling recovery stories even though every single one makes me more nervous
- **option 1:** related · headache three days straight, probably screens and not drinking water but part of me is already writing my own medical drama
- **option 1:** related · therapy today was heavy but good, we talked about why I say yes to everything and then resent it
- **option 3:** related · grade 2 · therapy today was heavy but good, we talked about why I say yes to everything and then resent it
- **option 3:** related · grade 2 · ngl I think I'm burnt out. not sad exactly, just empty by 3pm every day and dreading every slack notification
- **option 3:** related · grade 1 · headache three days straight, probably screens and not drinking water but part of me is already writing my own medical drama

### 83. it's beanie season and I'm thrilled, my ears have been freezing on the walk to work all week
*labels: clothes, weather & outdoors* · *option 1 LLM sorted it into: Personal Belongings*

- **baseline:** related · my beanie finally got a hole in it and I'm weirdly sad, it's been through two winters and a breakup. do I replace it or just sew it
- **baseline:** related · it's officially too chilly for cold brew in the morning, switched back to hot coffee and walking to work with it is a vibe
- **baseline:** related · first snow of the year!! the street looks like a postcard and I already know it'll be grey slush by tomorrow
- **option 1:** related · my beanie finally got a hole in it and I'm weirdly sad, it's been through two winters and a breakup. do I replace it or just sew it
- **option 1:** **UNRELATED** · my shoes have like 600 miles on them and you can feel the road through the sole now. new ones are $160 though so
- **option 1:** related · first snow of the year!! the street looks like a postcard and I already know it'll be grey slush by tomorrow
- **option 3:** related · grade 2 · my beanie finally got a hole in it and I'm weirdly sad, it's been through two winters and a breakup. do I replace it or just sew it
- **option 3:** related · grade 1 · it's officially too chilly for cold brew in the morning, switched back to hot coffee and walking to work with it is a vibe

### 84. got the offer!!! still can't believe it. now I have to tell my current manager and I feel weirdly guilty
*labels: work* · *option 1 LLM sorted it into: Work and Meetings, Money*

- **baseline:** related · everyone's whispering about layoffs and I can't focus on anything. updated my resume at lunch just in case
- **baseline:** related · do I actually like my job or do I just like the people I sit near. if they all left would I stay?
- **baseline:** related · manager put a 'quick sync' on my calendar for 4:55pm on a friday with no agenda. spent the whole weekend assuming I was getting fired
- **option 1:** related · everyone's whispering about layoffs and I can't focus on anything. updated my resume at lunch just in case
- **option 1:** related · do I actually like my job or do I just like the people I sit near. if they all left would I stay?
- **option 1:** related · manager put a 'quick sync' on my calendar for 4:55pm on a friday with no agenda. spent the whole weekend assuming I was getting fired
- **option 3:** related · grade 1 · everyone's whispering about layoffs and I can't focus on anything. updated my resume at lunch just in case
- **option 3:** related · grade 1 · manager put a 'quick sync' on my calendar for 4:55pm on a friday with no agenda. spent the whole weekend assuming I was getting fired

### 85. friend's birthday dinner tonight and I still don't have a gift. is a nice bottle of wine thoughtful or lazy
*labels: friends & dating, money* · *option 1 LLM sorted it into: Food and Drink, Personal Belongings*

- **baseline:** related · cooked dinner every night this week, nothing fancy, but I didn't order anything and my bank account noticed
- **baseline:** **UNRELATED** · found a perfect vintage denim jacket for $20 at the thrift store, it already has the fade I'd spend years trying to get
- **baseline:** related · is it weird to bring a book to a party. not to read the whole time, just for the part where I'm hiding in the kitchen
- **option 1:** related · cooked dinner every night this week, nothing fancy, but I didn't order anything and my bank account noticed
- **option 1:** **UNRELATED** · found a perfect vintage denim jacket for $20 at the thrift store, it already has the fade I'd spend years trying to get
- **option 1:** related · is it weird to bring a book to a party. not to read the whole time, just for the part where I'm hiding in the kitchen
- **option 3:** no links

### 86. the new zelda trailer has me unwell, already rearranging my whole spring around a release date that isn't even announced
*labels: gaming* · *option 1 LLM sorted it into: Hobbies and Interests*

- **baseline:** **UNRELATED** · one late movie night and my sleep schedule is completely fried, two days of feeling like a ghost for one movie
- **baseline:** **UNRELATED** · the new album is kinda mid ngl. two great songs and then a lot of filler, which sucks because I waited three years for it
- **baseline:** related · raining all week, which is the universe telling me to stay in and finally finish elden ring
- **option 1:** **UNRELATED** · one late movie night and my sleep schedule is completely fried, two days of feeling like a ghost for one movie
- **option 1:** **UNRELATED** · the new album is kinda mid ngl. two great songs and then a lot of filler, which sucks because I waited three years for it
- **option 1:** related · raining all week, which is the universe telling me to stay in and finally finish elden ring
- **option 3:** related · grade 2 · replaying the same zelda dungeon for an hour because I forgot where the small key was. it was in the first room

### 87. first attempt at sourdough came out like a decorative brick. the starter smells amazing though so I'm blaming my oven
*labels: food & cooking* · *option 1 LLM sorted it into: Food and Drink, Hobbies and Interests*

- **baseline:** **UNRELATED** · switched to a light roast and it tastes almost like tea, which I didn't expect. not sure I'm a convert yet
- **baseline:** related · burned the garlic again. every recipe says 30 seconds and every time I turn around for 31
- **baseline:** related · grandma's dal hits different when she makes it. I follow her recipe exactly and it's never the same, she's hiding something
- **option 1:** **UNRELATED** · switched to a light roast and it tastes almost like tea, which I didn't expect. not sure I'm a convert yet
- **option 1:** related · grandma's dal hits different when she makes it. I follow her recipe exactly and it's never the same, she's hiding something
- **option 1:** related · burned the garlic again. every recipe says 30 seconds and every time I turn around for 31
- **option 3:** related · grade 1 · burned the garlic again. every recipe says 30 seconds and every time I turn around for 31
- **option 3:** related · grade 1 · grandma's dal hits different when she makes it. I follow her recipe exactly and it's never the same, she's hiding something
- **option 3:** related · grade 1 · meal prepped chicken, rice and roasted broccoli for the whole week and felt like an actual functioning adult for once

### 88. tried running at 6am and the sunrise over the water was unreal. okay early people, I get it now. still not doing it again tomorrow
*labels: exercise & sports, weather & outdoors* · *option 1 LLM sorted it into: Exercise and Fitness, Philosophy and Nature*

- **baseline:** related · finally ran a 10k under an hour!! legs are destroyed but I've been chasing that number since march
- **baseline:** related · light jog this morning, nothing crazy, just wanted to move after sitting all week
- **baseline:** related · I hate running but I keep signing up for 5ks because I like the version of me that finishes them
- **option 1:** related · finally ran a 10k under an hour!! legs are destroyed but I've been chasing that number since march
- **option 1:** related · light jog this morning, nothing crazy, just wanted to move after sitting all week
- **option 1:** related · I hate running but I keep signing up for 5ks because I like the version of me that finishes them
- **option 3:** related · grade 2 · finally ran a 10k under an hour!! legs are destroyed but I've been chasing that number since march
- **option 3:** related · grade 2 · light jog this morning, nothing crazy, just wanted to move after sitting all week
- **option 3:** related · grade 1 · I hate running but I keep signing up for 5ks because I like the version of me that finishes them

### 89. thinking about deleting instagram for a month, I open it without deciding to, like a reflex
*labels: tech & AI, musings* · *option 1 LLM sorted it into: Mental Health, Hobbies and Interests*

- **baseline:** **UNRELATED** · opened the credit card statement, saw the total, and closed the app like that would make it go away
- **baseline:** related · what if dreams are just your brain doing cleanup, deleting files and accidentally previewing a few on the way out
- **baseline:** **UNRELATED** · I should really start saving more, my savings account looks like a typo. maybe an automatic transfer every payday
- **option 1:** related · what if dreams are just your brain doing cleanup, deleting files and accidentally previewing a few on the way out
- **option 3:** **UNRELATED** · grade 1 · she texted back 'haha yeah' three days ago and I still haven't replied because I've been drafting the perfect casual response
- **option 3:** related · grade 1 · third night in a row just staring at the ceiling replaying a conversation from 2019. my brain picks the worst times to get productive
- **option 3:** **UNRELATED** · grade 1 · group chat has been dead for a week. did everyone get busy or did I say something weird in it. scrolling back to check

### 90. lowkey miss dorm life, everyone was just down the hall. now hanging out takes two weeks of scheduling
*labels: friends & dating, musings* · *option 1 LLM sorted it into: Housing and Rent*

- **baseline:** related · group chat has been dead for a week. did everyone get busy or did I say something weird in it. scrolling back to check
- **baseline:** **UNRELATED** · standup ran 40 minutes again and the only decision we made was to schedule another meeting about it
- **baseline:** **UNRELATED** · parents visiting saturday so the apartment needs to look like I have my life together by then. starting with the vacuum
- **option 1:** **UNRELATED** · parents visiting saturday so the apartment needs to look like I have my life together by then. starting with the vacuum
- **option 1:** **UNRELATED** · landlord raised the rent another 200 and called it a 'market adjustment' like that makes it better. starting to look at places further out
- **option 1:** **UNRELATED** · standup ran 40 minutes again and the only decision we made was to schedule another meeting about it
- **option 3:** related · grade 2 · group chat has been dead for a week. did everyone get busy or did I say something weird in it. scrolling back to check

### 91. neighbor's dog starts barking the second I join a call. I think it knows. I think it's personal
*labels: animals & pets, work, home* · *option 1: fit a category by embedding, no LLM call*

- **baseline:** related · deadass the best part of my day is walking the dog at sunset, he stops to smell the same tree every time like it has new gossip
- **baseline:** related · do fish know they're wet or is it like how we don't notice air. follow-up: is a fish ever thirsty
- **baseline:** related · can't think in the open office today, two people on calls and one guy eating chips directly into his mic. booking a room tomorrow
- **option 1:** related · deadass the best part of my day is walking the dog at sunset, he stops to smell the same tree every time like it has new gossip
- **option 1:** related · asked an AI to make a portrait of my dog and it gave him six legs and a human smile. framed it anyway
- **option 1:** related · the vet bill for one ear infection was more than my rent. pet insurance suddenly sounds like a very adult decision
- **option 3:** related · grade 2 · deadass the best part of my day is walking the dog at sunset, he stops to smell the same tree every time like it has new gossip
- **option 3:** related · grade 2 · the vet bill for one ear infection was more than my rent. pet insurance suddenly sounds like a very adult decision
- **option 3:** **UNRELATED** · grade 1 · sat on the river bank for an hour after work, didn't touch my phone once, just watched people walk their dogs. need to do that more

### 92. making a real budget this weekend, spreadsheet and everything, and this time I'm actually going to look at it after week one
*labels: money* · *option 1 LLM sorted it into: Money*

- **baseline:** related · checked my bank app and $340 on takeout this month. I own a kitchen. I own pans.
- **baseline:** related · cooked dinner every night this week, nothing fancy, but I didn't order anything and my bank account noticed
- **baseline:** related · I should really start saving more, my savings account looks like a typo. maybe an automatic transfer every payday
- **option 1:** related · I should really start saving more, my savings account looks like a typo. maybe an automatic transfer every payday
- **option 1:** related · paycheck finally hit the bank account after the payroll mess and I immediately paid off the card. we're so back
- **option 1:** related · checked my bank app and $340 on takeout this month. I own a kitchen. I own pans.
- **option 3:** related · grade 2 · checked my bank app and $340 on takeout this month. I own a kitchen. I own pans.
- **option 3:** related · grade 2 · cooked dinner every night this week, nothing fancy, but I didn't order anything and my bank account noticed
- **option 3:** related · grade 2 · I should really start saving more, my savings account looks like a typo. maybe an automatic transfer every payday

### 93. headphones died twenty minutes into a 7 hour flight next to a crying baby. the universe is testing me
*labels: travel, tech & AI* · *option 1 LLM sorted it into: Travel and Transportation*

- **baseline:** **UNRELATED** · crashed on the couch at 8pm with the lights on and woke up at 2am not knowing what day it was
- **baseline:** related · 4am in a hotel in lisbon, wide awake, ate a pastel de nata from the minibar out of spite. jet lag always wins
- **baseline:** related · mom keeps asking when I'm coming home for the holidays and I keep saying 'soon' because flights are insane right now
- **option 1:** related · mom keeps asking when I'm coming home for the holidays and I keep saying 'soon' because flights are insane right now
- **option 1:** related · the flight with the 9 hour layover in reykjavik is $300 cheaper. is that a deal or a trap. could I leave the airport?
- **option 1:** related · running late for my flight, the security line is wrapping around the terminal and the guy in front of me brought a full bottle of shampoo
- **option 3:** related · grade 1 · new phone and the battery is dying by noon already. paid a thousand dollars to carry a charger everywhere
- **option 3:** related · grade 1 · left my charger at the airbnb and my phone is on 9%. the host isn't answering. this is how it ends
- **option 3:** related · grade 1 · keyboard died in the middle of an email, which I'm taking as a sign to log off for the day

### 94. if I could only eat one cuisine forever it'd be thai, but my spice tolerance has gone down since I moved here and that scares me
*labels: food & cooking* · *option 1 LLM sorted it into: Food and Drink*

- **baseline:** **UNRELATED** · switched to a light roast and it tastes almost like tea, which I didn't expect. not sure I'm a convert yet
- **baseline:** **UNRELATED** · the oat cortado from the little place on 5th is so good that I've started planning my walk to the office around it, which is probably a problem
- **baseline:** related · meal prepped chicken, rice and roasted broccoli for the whole week and felt like an actual functioning adult for once
- **option 1:** **UNRELATED** · switched to a light roast and it tastes almost like tea, which I didn't expect. not sure I'm a convert yet
- **option 1:** related · meal prepped chicken, rice and roasted broccoli for the whole week and felt like an actual functioning adult for once
- **option 1:** **UNRELATED** · the oat cortado from the little place on 5th is so good that I've started planning my walk to the office around it, which is probably a problem
- **option 3:** **UNRELATED** · grade 1 · caught a cold from someone on the train and now everything tastes like cardboard, including the soup my roommate made me
- **option 3:** related · grade 1 · checked my bank app and $340 on takeout this month. I own a kitchen. I own pans.
- **option 3:** related · grade 1 · need to call grandma this weekend, she always asks if I'm eating enough and honestly the answer lately is no

### 95. lower back is wrecked from my desk chair, spending 8 hours a day in it so a good one is probably worth it even if it's expensive
*labels: health, work, money* · *option 1 LLM sorted it into: Exercise and Fitness, Money*

- **baseline:** related · wrist has been tingling after long days at the keyboard, might be time for one of those weird vertical mice
- **baseline:** related · lowkey want to learn piano this winter, there's a keyboard on marketplace for 80 bucks and I keep looking at it
- **baseline:** related · knees are sore after the long run sunday, might have to swap in some biking this week so they don't give out completely
- **option 1:** related · wrist has been tingling after long days at the keyboard, might be time for one of those weird vertical mice
- **option 1:** related · knees are sore after the long run sunday, might have to swap in some biking this week so they don't give out completely
- **option 1:** **UNRELATED** · sometimes I feel like I don't have energy in the morning, but the gym is definitely helpful for that. ironic that the tired fix is more tired
- **option 3:** related · grade 2 · wrist has been tingling after long days at the keyboard, might be time for one of those weird vertical mice
- **option 3:** **UNRELATED** · grade 1 · camping this weekend if the rain holds off, haven't slept in a tent since high school and my back is already worried

### 96. doing a full spring clean in november, which feels like the energy of someone avoiding an actual task
*labels: home, work* · *option 1 LLM sorted it into: Hobbies and Interests*

- **baseline:** related · I hate doing laundry, the washing part is fine but folding is a punishment designed for people who did something wrong in a past life
- **baseline:** **UNRELATED** · sometimes I feel like I don't have energy in the morning, but the gym is definitely helpful for that. ironic that the tired fix is more tired
- **baseline:** **UNRELATED** · third night in a row just staring at the ceiling replaying a conversation from 2019. my brain picks the worst times to get productive
- **option 1:** **UNRELATED** · sometimes I feel like I don't have energy in the morning, but the gym is definitely helpful for that. ironic that the tired fix is more tired
- **option 1:** **UNRELATED** · light jog this morning, nothing crazy, just wanted to move after sitting all week
- **option 1:** related · I hate doing laundry, the washing part is fine but folding is a punishment designed for people who did something wrong in a past life
- **option 3:** related · grade 2 · parents visiting saturday so the apartment needs to look like I have my life together by then. starting with the vacuum

### 97. should I learn to code properly or is AI going to write all of it anyway. either way probably good to understand what it's writing
*labels: tech & AI, learning* · *option 1 LLM sorted it into: Work and Meetings, Hobbies and Interests*

- **baseline:** related · I hate AI art but I also used it to make my friend's birthday card so who am I really
- **baseline:** related · heard a song that turned out to be fully AI generated and it actually slaps. not sure how to feel about that
- **baseline:** related · AI is getting scary fr. saw a video of a politician saying something they never said and I genuinely couldn't tell
- **option 1:** related · I hate AI art but I also used it to make my friend's birthday card so who am I really
- **option 1:** related · AI is getting scary fr. saw a video of a politician saying something they never said and I genuinely couldn't tell
- **option 1:** related · heard a song that turned out to be fully AI generated and it actually slaps. not sure how to feel about that
- **option 3:** related · grade 2 · heard a song that turned out to be fully AI generated and it actually slaps. not sure how to feel about that
- **option 3:** related · grade 2 · python keeps throwing the same import error and stackoverflow answers from 2014 are not helping. close to just rewriting the whole thing
- **option 3:** related · grade 2 · will chatbots take my job in 5 years or will they just make the boring parts faster. depends who you ask and what they're selling

### 98. the barista remembered my order today without me saying it. small thing but I felt like a regular in a sitcom
*labels: coffee* · *option 1 LLM sorted it into: Food and Drink*

- **baseline:** **UNRELATED** · cooked dinner every night this week, nothing fancy, but I didn't order anything and my bank account noticed
- **baseline:** **UNRELATED** · weirdest dream: my old math teacher was running a coffee shop on a boat and kept telling me the espresso was 'structurally unsound'
- **baseline:** related · caffeine is the only thing holding this week together, I'm on my third espresso and it's not even 2pm
- **option 1:** **UNRELATED** · cooked dinner every night this week, nothing fancy, but I didn't order anything and my bank account noticed
- **option 1:** related · caffeine is the only thing holding this week together, I'm on my third espresso and it's not even 2pm
- **option 1:** related · switched to a light roast and it tastes almost like tea, which I didn't expect. not sure I'm a convert yet
- **option 3:** **UNRELATED** · grade 1 · weirdest dream: my old math teacher was running a coffee shop on a boat and kept telling me the espresso was 'structurally unsound'
- **option 3:** related · grade 1 · caffeine is the only thing holding this week together, I'm on my third espresso and it's not even 2pm
- **option 3:** related · grade 1 · trying to cut down to one coffee a day. day 2 and I have a headache that feels personal

### 99. camping this weekend if the rain holds off, haven't slept in a tent since high school and my back is already worried
*labels: weather & outdoors, travel* · *option 1 LLM sorted it into: Hobbies and Interests, Travel and Transportation*

- **baseline:** related · friends want to do a hiking trip next weekend but part of me just wants to sleep for 48 hours. both sound perfect honestly
- **baseline:** related · raining all week, which is the universe telling me to stay in and finally finish elden ring
- **baseline:** related · humidity today is actually criminal, walked to the store and arrived looking like I swam there
- **option 1:** related · friends want to do a hiking trip next weekend but part of me just wants to sleep for 48 hours. both sound perfect honestly
- **option 1:** related · raining all week, which is the universe telling me to stay in and finally finish elden ring
- **option 1:** related · humidity today is actually criminal, walked to the store and arrived looking like I swam there
- **option 3:** related · grade 1 · friends want to do a hiking trip next weekend but part of me just wants to sleep for 48 hours. both sound perfect honestly
- **option 3:** **UNRELATED** · grade 1 · lower back is wrecked from my desk chair, spending 8 hours a day in it so a good one is probably worth it even if it's expensive

### 100. lost my voice yelling at the game last night, the ref missed a call so bad the whole bar booed
*labels: exercise & sports* · *option 1 LLM sorted it into: Hobbies and Interests*

- **baseline:** related · stayed up way too late watching that tennis match, the fifth set tiebreak was unreal. worth being useless today
- **baseline:** **UNRELATED** · standup ran 40 minutes again and the only decision we made was to schedule another meeting about it
- **baseline:** **UNRELATED** · the moon was huge and orange over the parking lot tonight, everyone getting out of their cars stopped to look
- **option 1:** related · stayed up way too late watching that tennis match, the fifth set tiebreak was unreal. worth being useless today
- **option 1:** **UNRELATED** · heard a song that turned out to be fully AI generated and it actually slaps. not sure how to feel about that
- **option 1:** **UNRELATED** · standup ran 40 minutes again and the only decision we made was to schedule another meeting about it
- **option 3:** related · grade 1 · stayed up way too late watching that tennis match, the fifth set tiebreak was unreal. worth being useless today
- **option 3:** **UNRELATED** · grade 2 · game crashed right as the boss hit its last phase. two hours of progress gone and I'm going to bed angry

### 101. I love the gym more than I expected to, it's the one hour a day nobody can email me
*labels: exercise & sports, work* · *option 1 LLM sorted it into: Exercise and Fitness*

- **baseline:** related · sometimes I feel like I don't have energy in the morning, but the gym is definitely helpful for that. ironic that the tired fix is more tired
- **baseline:** related · got a parking ticket outside the gym, paid $60 to go work out. the irony is not lost on me
- **baseline:** related · ngl I think I'm burnt out. not sad exactly, just empty by 3pm every day and dreading every slack notification
- **option 1:** related · sometimes I feel like I don't have energy in the morning, but the gym is definitely helpful for that. ironic that the tired fix is more tired
- **option 1:** related · got a parking ticket outside the gym, paid $60 to go work out. the irony is not lost on me
- **option 1:** related · hit 315 on deadlift today, been stuck at 295 for months. the guy next to me fist-bumped me and I think we're friends now
- **option 3:** related · grade 2 · sometimes I feel like I don't have energy in the morning, but the gym is definitely helpful for that. ironic that the tired fix is more tired
- **option 3:** related · grade 2 · hit 315 on deadlift today, been stuck at 295 for months. the guy next to me fist-bumped me and I think we're friends now
- **option 3:** related · grade 1 · ngl I think I'm burnt out. not sad exactly, just empty by 3pm every day and dreading every slack notification

### 102. my playlist keeps shuffling back to the same three songs and I hate it, there are 400 songs in there, use them
*labels: music, tech & AI* · *option 1 LLM sorted it into: Hobbies and Interests*

- **baseline:** related · the new album is kinda mid ngl. two great songs and then a lot of filler, which sucks because I waited three years for it
- **baseline:** related · this playlist has been on repeat all morning, perfect for getting through emails without wanting to walk into the sea
- **baseline:** related · heard a song that turned out to be fully AI generated and it actually slaps. not sure how to feel about that
- **option 1:** related · the new album is kinda mid ngl. two great songs and then a lot of filler, which sucks because I waited three years for it
- **option 1:** related · this playlist has been on repeat all morning, perfect for getting through emails without wanting to walk into the sea
- **option 1:** related · heard a song that turned out to be fully AI generated and it actually slaps. not sure how to feel about that
- **option 3:** related · grade 1 · this playlist has been on repeat all morning, perfect for getting through emails without wanting to walk into the sea
- **option 3:** related · grade 2 · python keeps throwing the same import error and stackoverflow answers from 2014 are not helping. close to just rewriting the whole thing
- **option 3:** **UNRELATED** · grade 2 · replaying the same zelda dungeon for an hour because I forgot where the small key was. it was in the first room

### 103. my little brother destroyed me at mario kart again and talked trash the whole time. I need to train in secret before thanksgiving
*labels: gaming, family* · *option 1 LLM sorted it into: Hobbies and Interests*

- **baseline:** related · my sister's wedding is in june and she wants me to give a speech. I have exactly one embarrassing story and she'll kill me for it
- **baseline:** **UNRELATED** · hit 315 on deadlift today, been stuck at 295 for months. the guy next to me fist-bumped me and I think we're friends now
- **option 1:** related · my sister's wedding is in june and she wants me to give a speech. I have exactly one embarrassing story and she'll kill me for it
- **option 1:** **UNRELATED** · matched with someone who also climbs, we're meeting at the bouldering gym saturday. either a great first date or a very public failure
- **option 1:** **UNRELATED** · hit 315 on deadlift today, been stuck at 295 for months. the guy next to me fist-bumped me and I think we're friends now
- **option 3:** related · grade 1 · game crashed right as the boss hit its last phase. two hours of progress gone and I'm going to bed angry
- **option 3:** related · grade 1 · replaying the same zelda dungeon for an hour because I forgot where the small key was. it was in the first room

### 104. do I actually like my job or do I just like the people I sit near. if they all left would I stay?
*labels: work, musings* · *option 1 LLM sorted it into: Work and Meetings*

- **baseline:** related · everyone's whispering about layoffs and I can't focus on anything. updated my resume at lunch just in case
- **baseline:** related · will chatbots take my job in 5 years or will they just make the boring parts faster. depends who you ask and what they're selling
- **baseline:** related · got the offer!!! still can't believe it. now I have to tell my current manager and I feel weirdly guilty
- **option 1:** related · everyone's whispering about layoffs and I can't focus on anything. updated my resume at lunch just in case
- **option 1:** related · will chatbots take my job in 5 years or will they just make the boring parts faster. depends who you ask and what they're selling
- **option 1:** related · got the offer!!! still can't believe it. now I have to tell my current manager and I feel weirdly guilty
- **option 3:** related · grade 1 · ngl I think I'm burnt out. not sad exactly, just empty by 3pm every day and dreading every slack notification
- **option 3:** related · grade 1 · manager put a 'quick sync' on my calendar for 4:55pm on a friday with no agenda. spent the whole weekend assuming I was getting fired

### 105. therapy today was heavy but good, we talked about why I say yes to everything and then resent it
*labels: health, musings* · *option 1 LLM sorted it into: Mental Health*

- **baseline:** related · dentist says I grind my teeth at night, which explains the jaw pain in the mornings. stress has to go somewhere I guess
- **baseline:** related · headache three days straight, probably screens and not drinking water but part of me is already writing my own medical drama
- **baseline:** related · trying to cut down to one coffee a day. day 2 and I have a headache that feels personal
- **option 1:** related · headache three days straight, probably screens and not drinking water but part of me is already writing my own medical drama
- **option 1:** related · dentist says I grind my teeth at night, which explains the jaw pain in the mornings. stress has to go somewhere I guess
- **option 1:** related · jaw surgery is in two weeks and I keep googling recovery stories even though every single one makes me more nervous
- **option 3:** related · grade 2 · dentist says I grind my teeth at night, which explains the jaw pain in the mornings. stress has to go somewhere I guess

### 106. the moon was huge and orange over the parking lot tonight, everyone getting out of their cars stopped to look
*labels: weather & outdoors* · *option 1 LLM sorted it into: Nature Observations*

- **baseline:** **UNRELATED** · crashed on the couch at 8pm with the lights on and woke up at 2am not knowing what day it was
- **baseline:** related · first snow of the year!! the street looks like a postcard and I already know it'll be grey slush by tomorrow
- **baseline:** **UNRELATED** · lost my voice yelling at the game last night, the ref missed a call so bad the whole bar booed
- **option 1:** **UNRELATED** · crashed on the couch at 8pm with the lights on and woke up at 2am not knowing what day it was
- **option 1:** related · deadass the best part of my day is walking the dog at sunset, he stops to smell the same tree every time like it has new gossip
- **option 1:** related · first snow of the year!! the street looks like a postcard and I already know it'll be grey slush by tomorrow
- **option 3:** related · grade 1 · tried running at 6am and the sunrise over the water was unreal. okay early people, I get it now. still not doing it again tomorrow
- **option 3:** related · grade 1 · deadass the best part of my day is walking the dog at sunset, he stops to smell the same tree every time like it has new gossip

### 107. passport expires in april and the trip is in may. renewal takes 8 weeks. future me is going to be so stressed
*labels: travel* · *option 1: fit a category by embedding, no LLM call*

- **baseline:** **UNRELATED** · paid for that online design course in january and I'm on lesson 3. access expires next month. this is a cry for help
- **baseline:** related · the flight with the 9 hour layover in reykjavik is $300 cheaper. is that a deal or a trap. could I leave the airport?
- **baseline:** related · mom keeps asking when I'm coming home for the holidays and I keep saying 'soon' because flights are insane right now
- **option 1:** related · the flight with the 9 hour layover in reykjavik is $300 cheaper. is that a deal or a trap. could I leave the airport?
- **option 1:** related · mom keeps asking when I'm coming home for the holidays and I keep saying 'soon' because flights are insane right now
- **option 1:** related · booked the train through the alps for august, eight hours of windows and mountains, already planning which snacks to bring
- **option 3:** related · grade 1 · the flight with the 9 hour layover in reykjavik is $300 cheaper. is that a deal or a trap. could I leave the airport?
- **option 3:** related · grade 1 · mom keeps asking when I'm coming home for the holidays and I keep saying 'soon' because flights are insane right now
- **option 3:** related · grade 1 · running late for my flight, the security line is wrapping around the terminal and the guy in front of me brought a full bottle of shampoo

### 108. roommate ate my leftovers that I specifically labeled with my name and a skull. this is war
*labels: home, food & cooking, friends & dating* · *option 1 LLM sorted it into: Personal Belongings*

- **baseline:** related · caught a cold from someone on the train and now everything tastes like cardboard, including the soup my roommate made me
- **baseline:** related · cooked dinner every night this week, nothing fancy, but I didn't order anything and my bank account noticed
- **baseline:** related · meal prepped chicken, rice and roasted broccoli for the whole week and felt like an actual functioning adult for once
- **option 1:** related · caught a cold from someone on the train and now everything tastes like cardboard, including the soup my roommate made me
- **option 1:** related · cooked dinner every night this week, nothing fancy, but I didn't order anything and my bank account noticed
- **option 1:** related · meal prepped chicken, rice and roasted broccoli for the whole week and felt like an actual functioning adult for once
- **option 3:** related · grade 1 · the dishes have been in the sink for three days and at this point it's a standoff. they're not going to win

### 109. heard a song that turned out to be fully AI generated and it actually slaps. not sure how to feel about that
*labels: music, tech & AI* · *option 1 LLM sorted it into: Hobbies and Interests*

- **baseline:** related · I hate AI art but I also used it to make my friend's birthday card so who am I really
- **baseline:** related · should I learn to code properly or is AI going to write all of it anyway. either way probably good to understand what it's writing
- **baseline:** related · AI is getting scary fr. saw a video of a politician saying something they never said and I genuinely couldn't tell
- **option 1:** related · I hate AI art but I also used it to make my friend's birthday card so who am I really
- **option 1:** related · should I learn to code properly or is AI going to write all of it anyway. either way probably good to understand what it's writing
- **option 1:** related · AI is getting scary fr. saw a video of a politician saying something they never said and I genuinely couldn't tell
- **option 3:** related · grade 2 · I hate AI art but I also used it to make my friend's birthday card so who am I really
- **option 3:** related · grade 2 · should I learn to code properly or is AI going to write all of it anyway. either way probably good to understand what it's writing
- **option 3:** related · grade 2 · AI is getting scary fr. saw a video of a politician saying something they never said and I genuinely couldn't tell

### 110. light jog this morning, nothing crazy, just wanted to move after sitting all week
*labels: exercise & sports* · *option 1: fit a category by embedding, no LLM call*

- **baseline:** related · finally ran a 10k under an hour!! legs are destroyed but I've been chasing that number since march
- **baseline:** related · sometimes I feel like I don't have energy in the morning, but the gym is definitely helpful for that. ironic that the tired fix is more tired
- **baseline:** related · tried running at 6am and the sunrise over the water was unreal. okay early people, I get it now. still not doing it again tomorrow
- **option 1:** related · sometimes I feel like I don't have energy in the morning, but the gym is definitely helpful for that. ironic that the tired fix is more tired
- **option 1:** related · finally ran a 10k under an hour!! legs are destroyed but I've been chasing that number since march
- **option 1:** related · knees are sore after the long run sunday, might have to swap in some biking this week so they don't give out completely
- **option 3:** related · grade 2 · finally ran a 10k under an hour!! legs are destroyed but I've been chasing that number since march
- **option 3:** related · grade 2 · sometimes I feel like I don't have energy in the morning, but the gym is definitely helpful for that. ironic that the tired fix is more tired
- **option 3:** related · grade 2 · tried running at 6am and the sunrise over the water was unreal. okay early people, I get it now. still not doing it again tomorrow

### 111. switched to a light roast and it tastes almost like tea, which I didn't expect. not sure I'm a convert yet
*labels: coffee* · *option 1 LLM sorted it into: Food and Drink*

- **baseline:** **UNRELATED** · first attempt at sourdough came out like a decorative brick. the starter smells amazing though so I'm blaming my oven
- **baseline:** **UNRELATED** · if I could only eat one cuisine forever it'd be thai, but my spice tolerance has gone down since I moved here and that scares me
- **baseline:** **UNRELATED** · caught a cold from someone on the train and now everything tastes like cardboard, including the soup my roommate made me
- **option 1:** **UNRELATED** · if I could only eat one cuisine forever it'd be thai, but my spice tolerance has gone down since I moved here and that scares me
- **option 1:** **UNRELATED** · first attempt at sourdough came out like a decorative brick. the starter smells amazing though so I'm blaming my oven
- **option 1:** **UNRELATED** · meal prepped chicken, rice and roasted broccoli for the whole week and felt like an actual functioning adult for once
- **option 3:** related · grade 2 · it's officially too chilly for cold brew in the morning, switched back to hot coffee and walking to work with it is a vibe
- **option 3:** related · grade 2 · the oat cortado from the little place on 5th is so good that I've started planning my walk to the office around it, which is probably a problem
- **option 3:** related · grade 2 · trying to cut down to one coffee a day. day 2 and I have a headache that feels personal

### 112. been thinking about moving back home for a year to save money and figure out what I want, but I'm scared it'll feel like going backwards even though everyone says it's the smart move
*labels: family, money, musings* · *option 1 LLM sorted it into: Housing and Rent, Money*

- **baseline:** related · I should really start saving more, my savings account looks like a typo. maybe an automatic transfer every payday
- **baseline:** related · landlord raised the rent another 200 and called it a 'market adjustment' like that makes it better. starting to look at places further out
- **baseline:** related · do I actually like my job or do I just like the people I sit near. if they all left would I stay?
- **option 1:** related · landlord raised the rent another 200 and called it a 'market adjustment' like that makes it better. starting to look at places further out
- **option 1:** related · I should really start saving more, my savings account looks like a typo. maybe an automatic transfer every payday
- **option 1:** related · making a real budget this weekend, spreadsheet and everything, and this time I'm actually going to look at it after week one
- **option 3:** related · grade 1 · I should really start saving more, my savings account looks like a typo. maybe an automatic transfer every payday
- **option 3:** related · grade 1 · landlord raised the rent another 200 and called it a 'market adjustment' like that makes it better. starting to look at places further out
- **option 3:** related · grade 1 · making a real budget this weekend, spreadsheet and everything, and this time I'm actually going to look at it after week one

### 113. weirdest dream: my old math teacher was running a coffee shop on a boat and kept telling me the espresso was 'structurally unsound'
*labels: sleep, musings* · *option 1 LLM sorted it into: Hobbies and Interests*

- **baseline:** **UNRELATED** · the barista remembered my order today without me saying it. small thing but I felt like a regular in a sitcom
- **baseline:** related · what if dreams are just your brain doing cleanup, deleting files and accidentally previewing a few on the way out
- **baseline:** **UNRELATED** · it's officially too chilly for cold brew in the morning, switched back to hot coffee and walking to work with it is a vibe
- **option 1:** **UNRELATED** · the barista remembered my order today without me saying it. small thing but I felt like a regular in a sitcom
- **option 1:** related · 4am in a hotel in lisbon, wide awake, ate a pastel de nata from the minibar out of spite. jet lag always wins
- **option 1:** **UNRELATED** · it's officially too chilly for cold brew in the morning, switched back to hot coffee and walking to work with it is a vibe
- **option 3:** **UNRELATED** · grade 1 · the barista remembered my order today without me saying it. small thing but I felt like a regular in a sitcom
- **option 3:** related · grade 1 · what if dreams are just your brain doing cleanup, deleting files and accidentally previewing a few on the way out
- **option 3:** related · grade 1 · caffeine is the only thing holding this week together, I'm on my third espresso and it's not even 2pm

### 114. ok random but what if every apartment building had a shared rooftop garden, you'd actually meet your neighbors and get free tomatoes out of it
*labels: musings, home* · *option 1 LLM sorted it into: Community Resources, Housing and Rent*

- **baseline:** related · what if every neighborhood had a tool library like a book library, nobody needs to own a drill they use twice a year
- **baseline:** **UNRELATED** · dad sent a 4 minute voice memo about his tomato plants and honestly it was the most peaceful thing I heard all week
- **baseline:** **UNRELATED** · the oat cortado from the little place on 5th is so good that I've started planning my walk to the office around it, which is probably a problem
- **option 1:** related · what if every neighborhood had a tool library like a book library, nobody needs to own a drill they use twice a year
- **option 1:** related · landlord raised the rent another 200 and called it a 'market adjustment' like that makes it better. starting to look at places further out
- **option 3:** related · grade 2 · what if every neighborhood had a tool library like a book library, nobody needs to own a drill they use twice a year
- **option 3:** **UNRELATED** · grade 2 · dad sent a 4 minute voice memo about his tomato plants and honestly it was the most peaceful thing I heard all week

### 115. ngl I think I'm burnt out. not sad exactly, just empty by 3pm every day and dreading every slack notification
*labels: work, health* · *option 1 LLM sorted it into: Mental Health*

- **baseline:** related · everyone's whispering about layoffs and I can't focus on anything. updated my resume at lunch just in case
- **baseline:** related · I love the gym more than I expected to, it's the one hour a day nobody can email me
- **baseline:** **UNRELATED** · slept nine full hours and still woke up exhausted. maybe the problem is the 1am scrolling and not the hours
- **option 1:** related · everyone's whispering about layoffs and I can't focus on anything. updated my resume at lunch just in case
- **option 1:** **UNRELATED** · slept nine full hours and still woke up exhausted. maybe the problem is the 1am scrolling and not the hours
- **option 1:** **UNRELATED** · group chat has been dead for a week. did everyone get busy or did I say something weird in it. scrolling back to check
- **option 3:** related · grade 2 · everyone's whispering about layoffs and I can't focus on anything. updated my resume at lunch just in case
- **option 3:** **UNRELATED** · grade 2 · slept nine full hours and still woke up exhausted. maybe the problem is the 1am scrolling and not the hours
- **option 3:** related · grade 2 · manager put a 'quick sync' on my calendar for 4:55pm on a friday with no agenda. spent the whole weekend assuming I was getting fired

### 116. one late movie night and my sleep schedule is completely fried, two days of feeling like a ghost for one movie
*labels: sleep* · *option 1 LLM sorted it into: Mental Health, Hobbies and Interests*

- **baseline:** related · crashed on the couch at 8pm with the lights on and woke up at 2am not knowing what day it was
- **baseline:** related · slept nine full hours and still woke up exhausted. maybe the problem is the 1am scrolling and not the hours
- **baseline:** **UNRELATED** · the new zelda trailer has me unwell, already rearranging my whole spring around a release date that isn't even announced
- **option 1:** related · crashed on the couch at 8pm with the lights on and woke up at 2am not knowing what day it was
- **option 1:** related · slept nine full hours and still woke up exhausted. maybe the problem is the 1am scrolling and not the hours
- **option 1:** **UNRELATED** · the new zelda trailer has me unwell, already rearranging my whole spring around a release date that isn't even announced
- **option 3:** related · grade 2 · crashed on the couch at 8pm with the lights on and woke up at 2am not knowing what day it was
- **option 3:** related · grade 2 · slept nine full hours and still woke up exhausted. maybe the problem is the 1am scrolling and not the hours
- **option 3:** related · grade 1 · friends want to do a hiking trip next weekend but part of me just wants to sleep for 48 hours. both sound perfect honestly

### 117. keyboard died in the middle of an email, which I'm taking as a sign to log off for the day
*labels: tech & AI, work* · *option 1 LLM sorted it into: Work and Meetings*

- **baseline:** related · wrist has been tingling after long days at the keyboard, might be time for one of those weird vertical mice
- **baseline:** related · ngl I think I'm burnt out. not sad exactly, just empty by 3pm every day and dreading every slack notification
- **baseline:** **UNRELATED** · group chat has been dead for a week. did everyone get busy or did I say something weird in it. scrolling back to check
- **option 1:** related · wrist has been tingling after long days at the keyboard, might be time for one of those weird vertical mice
- **option 1:** related · manager put a 'quick sync' on my calendar for 4:55pm on a friday with no agenda. spent the whole weekend assuming I was getting fired
- **option 1:** **UNRELATED** · group chat has been dead for a week. did everyone get busy or did I say something weird in it. scrolling back to check
- **option 3:** related · grade 1 · wrist has been tingling after long days at the keyboard, might be time for one of those weird vertical mice
- **option 3:** related · grade 1 · ngl I think I'm burnt out. not sad exactly, just empty by 3pm every day and dreading every slack notification
- **option 3:** **UNRELATED** · grade 1 · game crashed right as the boss hit its last phase. two hours of progress gone and I'm going to bed angry

### 118. friends want to do a hiking trip next weekend but part of me just wants to sleep for 48 hours. both sound perfect honestly
*labels: weather & outdoors, friends & dating, sleep* · *option 1 LLM sorted it into: Mental Health, Hobbies and Interests*

- **baseline:** related · camping this weekend if the rain holds off, haven't slept in a tent since high school and my back is already worried
- **baseline:** related · one late movie night and my sleep schedule is completely fried, two days of feeling like a ghost for one movie
- **baseline:** related · booked the train through the alps for august, eight hours of windows and mountains, already planning which snacks to bring
- **option 1:** related · camping this weekend if the rain holds off, haven't slept in a tent since high school and my back is already worried
- **option 1:** related · one late movie night and my sleep schedule is completely fried, two days of feeling like a ghost for one movie
- **option 1:** related · booked the train through the alps for august, eight hours of windows and mountains, already planning which snacks to bring
- **option 3:** related · grade 1 · camping this weekend if the rain holds off, haven't slept in a tent since high school and my back is already worried
- **option 3:** related · grade 1 · one late movie night and my sleep schedule is completely fried, two days of feeling like a ghost for one movie
- **option 3:** related · grade 1 · booked the train through the alps for august, eight hours of windows and mountains, already planning which snacks to bring

### 119. got a parking ticket outside the gym, paid $60 to go work out. the irony is not lost on me
*labels: money, exercise & sports* · *option 1: fit a category by embedding, no LLM call*

- **baseline:** related · I love the gym more than I expected to, it's the one hour a day nobody can email me
- **baseline:** related · sometimes I feel like I don't have energy in the morning, but the gym is definitely helpful for that. ironic that the tired fix is more tired
- **baseline:** related · light jog this morning, nothing crazy, just wanted to move after sitting all week
- **option 1:** related · I love the gym more than I expected to, it's the one hour a day nobody can email me
- **option 1:** related · sometimes I feel like I don't have energy in the morning, but the gym is definitely helpful for that. ironic that the tired fix is more tired
- **option 1:** related · light jog this morning, nothing crazy, just wanted to move after sitting all week
- **option 3:** related · grade 1 · sometimes I feel like I don't have energy in the morning, but the gym is definitely helpful for that. ironic that the tired fix is more tired
- **option 3:** related · grade 2 · new phone and the battery is dying by noon already. paid a thousand dollars to carry a charger everywhere

### 120. grandma's dal hits different when she makes it. I follow her recipe exactly and it's never the same, she's hiding something
*labels: food & cooking, family* · *option 1 LLM sorted it into: Food and Drink*

- **baseline:** related · burned the garlic again. every recipe says 30 seconds and every time I turn around for 31
- **baseline:** related · first attempt at sourdough came out like a decorative brick. the starter smells amazing though so I'm blaming my oven
- **baseline:** related · need to call grandma this weekend, she always asks if I'm eating enough and honestly the answer lately is no
- **option 1:** related · burned the garlic again. every recipe says 30 seconds and every time I turn around for 31
- **option 1:** **UNRELATED** · switched to a light roast and it tastes almost like tea, which I didn't expect. not sure I'm a convert yet
- **option 1:** related · first attempt at sourdough came out like a decorative brick. the starter smells amazing though so I'm blaming my oven
- **option 3:** related · grade 2 · need to call grandma this weekend, she always asks if I'm eating enough and honestly the answer lately is no
- **option 3:** related · grade 1 · burned the garlic again. every recipe says 30 seconds and every time I turn around for 31
- **option 3:** related · grade 1 · first attempt at sourdough came out like a decorative brick. the starter smells amazing though so I'm blaming my oven
