from . import ndvi, vegetation_cover, visible_light


def load() -> None:
    ndvi.register_processor()
    vegetation_cover.register_processor()
    visible_light.register_processors()
