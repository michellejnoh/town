# Drawings

Put your drawings in these folders. A file's name tells the game what it is.
Anything you haven't drawn yet shows up as a grey outline.

PNG files work best. A white background is fine, because it gets cleaned up
before the drawing goes in.

## people/

The name before `_` has to match an `id` in `town.json`. `me` is you.

    me_idle.png       standing still (required)
    me_walk_1.png     walking frames, 2 to 4 of them (optional)
    me_walk_2.png
    mina_idle.png
    ...

If you draw someone from the side, have them face right. The game flips them
when they walk left.

## pets/

    bori_idle.png     standing (required)
    bori_walk_1.png   walking frames, 2 to 4 (optional)
    bori_sit.png      sitting (optional)
    bori_sleep.png    sleeping (optional)

## houses/

    bakery_front.png  the outside, seen straight on (required)
    bakery_inside.png the room you see when you go in (optional)
    bakery_light.png  only the lit windows, everything else transparent (optional)

## background/

All of these are optional and repeat sideways to fill the street.

    far.png           hills or sky, far away (moves slowly)
    ground.png        the street itself
    near.png          grass or a fence close to the viewer (moves fast)

## Sizes

Draw at any size. The game scales everything by height using `town.json`:
a person is 150 tall by default, a pet is 70, and each house has its own
`width` and `height`.
