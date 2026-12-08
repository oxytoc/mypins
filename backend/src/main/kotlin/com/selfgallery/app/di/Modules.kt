package com.selfgallery.app.di

import com.selfgallery.app.service.GalleryService
import com.selfgallery.app.service.PhotoService
import org.koin.dsl.module

val appModule = module {
    single { GalleryService() }
    single { PhotoService() }
}
