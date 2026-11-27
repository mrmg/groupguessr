/** Friendly random names so people can jump straight in without typing one. */
const ADJECTIVES = [
  'Wandering', 'Curious', 'Intrepid', 'Lost', 'Dizzy', 'Plucky', 'Sleepy', 'Jolly', 'Sneaky', 'Brave',
  'Cheeky', 'Speedy', 'Fuzzy', 'Mighty', 'Nifty', 'Breezy', 'Zesty', 'Merry', 'Daring', 'Peckish',
];
const ANIMALS = [
  'Wombat', 'Otter', 'Puffin', 'Badger', 'Hedgehog', 'Llama', 'Penguin', 'Koala', 'Walrus', 'Narwhal',
  'Panda', 'Capybara', 'Alpaca', 'Lemur', 'Meerkat', 'Toucan', 'Yak', 'Gecko', 'Moose', 'Ferret',
];

export function randomName(rand: () => number = Math.random): string {
  const pick = (a: readonly string[]) => a[Math.floor(rand() * a.length)]!;
  return `${pick(ADJECTIVES)} ${pick(ANIMALS)}`;
}
