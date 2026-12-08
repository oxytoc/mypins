package com.mypins.app.di

import com.mypins.app.service.GalleryService
import com.mypins.app.service.PhotoService
import org.koin.dsl.module

val appModule = module {
    single { GalleryService() }
    single { PhotoService() }
}
